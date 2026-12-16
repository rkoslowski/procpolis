#include <procpolis/sources/processes.hpp>

#include "fs_ops.hpp"
#include "repeat.hpp"

#include <procpolis/common/parse.hpp>
#include <procpolis/common/unique_fd.hpp>
#include <procpolis/sources/process_parsers.hpp>

#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <climits>
#include <cstddef>
#include <span>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

namespace procpolis::sources {

using common::Result;
using common::UniqueFd;

namespace {

/// Details are read in every tenth pass, and not for everyone in the same one.
constexpr std::uint64_t kDetailPasses = 10;

/// Who has used nothing in this many passes is looked at less often, until that changes. Details
/// then take the first pass that both numbers allow: the twentieth.
constexpr std::uint64_t kAsleepAfter = 10;
constexpr std::uint64_t kAsleepPasses = 4;

/// Longer command lines are cut off. Browsers are started with some of 2,000 bytes, and the kernel
/// allows 2 MB.
constexpr std::size_t kMaxCommand = 4096;

/// Reads the beginning of a file in /proc, which is all of it if it is shorter than the buffer.
std::string_view read_start(const UniqueFd& fd, std::span<char> buffer) {
    const ssize_t count = ::pread(fd.get(), buffer.data(), buffer.size(), 0);
    return {buffer.data(), static_cast<std::size_t>(std::max<ssize_t>(count, 0))};
}

Result<std::string> read_link(int dir, const char* name) {
    std::array<char, PATH_MAX> target{};
    const ssize_t length = ::readlinkat(dir, name, target.data(), target.size());
    if (length < 0) {
        return common::fail_errno();
    }
    return std::string{target.data(), static_cast<std::size_t>(length)};
}

/// Reads /proc/PID/exe, which looks like a symlink but leads straight to the file. So it works for
/// files that are deleted, or that only exist inside a container.
void read_program(int dir, model::ProcessSighting& sighting, proto::ProcessInfo& info) {
    auto path = read_link(dir, "exe");
    if (!path) {
        if (is_permission_error(path.error())) {
            info.flags |= proto::ProcessFlags::Hidden;
        }
        return;
    }
    info.exe = std::move(*path);
    // The kernel's way to say it. Not st_nlink == 0: some filesystems don't count links, and a
    // deleted file can have another name elsewhere. A file that is really called that raises a
    // false alarm, and nothing more.
    constexpr std::string_view kMark = " (deleted)";
    if (info.exe.ends_with(kMark)) {
        info.flags |= proto::ProcessFlags::ProgramDeleted;
        info.exe.resize(info.exe.size() - kMark.size());
    }
    struct statx file{};
    if (::statx(dir, "exe", AT_NO_AUTOMOUNT, STATX_INO | STATX_BTIME, &file) == 0) {
        sighting.program = key_of(file);
    }
}

/// Reads a small file of a process. Empty if that isn't possible.
std::string_view read_file(int dir, const char* name, std::span<char> buffer) {
    const UniqueFd fd{::openat(dir, name, O_RDONLY | O_CLOEXEC)};
    return fd ? read_start(fd, buffer) : std::string_view{};
}

std::vector<std::uint32_t> read_namespaces(int dir) {
    constexpr std::array<const char*, proto::kNamespaceKinds> kLinks{
        "ns/cgroup", "ns/ipc", "ns/mnt", "ns/net", "ns/pid", "ns/time", "ns/user", "ns/uts"};
    std::vector<std::uint32_t> result;
    for (const char* link : kLinks) {
        const auto target = read_link(dir, link);
        const auto number = target ? parse_namespace(*target) : std::nullopt;
        if (!number) {
            return {}; // it belongs to somebody else, and then the rest does too
        }
        result.push_back(*number);
    }
    return result;
}

void read_rights(int proc, int dir, model::ProcessSighting& sighting, proto::ProcessInfo& info) {
    // Enough for a thousand groups. With more, the rights stay unknown.
    std::array<char, 16384> buffer{};
    auto status = parse_process_status(read_file(dir, "status", buffer));
    if (!status) {
        return;
    }
    auto& rights = info.rights.emplace(std::move(status->rights));
    if (status->tracer != 0) {
        // That is a thread. /proc doesn't list threads next to processes, but it has them.
        const auto path = std::to_string(status->tracer) + "/status";
        const auto tracer = parse_process_status(read_file(proc, path.c_str(), buffer));
        sighting.tracer_pid = tracer ? tracer->pid : 0;
    }
    auto label = read_file(dir, "attr/current", buffer);
    while (label.ends_with('\0') || label.ends_with('\n')) {
        label.remove_suffix(1);
    }
    rights.label = label;
    rights.namespaces = read_namespaces(dir);
    rights.uid_map = parse_id_map(read_file(dir, "uid_map", buffer));
    rights.gid_map = parse_id_map(read_file(dir, "gid_map", buffer));
}

} // namespace

Result<model::ProcessSighting> ProcessSource::read_one(int proc, std::uint32_t pid) {
    static const auto ticks_per_second = static_cast<double>(::sysconf(_SC_CLK_TCK));
    static const auto page_size = static_cast<double>(::sysconf(_SC_PAGESIZE));

    std::array<char, 1024> buffer{}; // the name has at most 64 bytes, and there are 50 numbers
    Known& known = known_[pid];
    if (known.stat && passes_ - known.active > kAsleepAfter &&
        (passes_ + pid) % kAsleepPasses != 0) {
        // Its PID was listed, so it is there. If the kernel has given it to somebody else
        // meanwhile, that shows two seconds later.
        known.seen = passes_;
        return known.sighting;
    }
    auto stat = parse_process_stat(read_start(known.stat, buffer));
    const bool is_new = !stat;
    if (is_new) {
        known.dir.reset(
            ::openat(proc, std::to_string(pid).c_str(), O_PATH | O_DIRECTORY | O_CLOEXEC));
        if (!known.dir) {
            return common::fail_errno();
        }
        known.stat.reset(::openat(known.dir.get(), "stat", O_RDONLY | O_CLOEXEC));
        if (!known.stat) {
            return common::fail_errno();
        }
        stat = parse_process_stat(read_start(known.stat, buffer));
        if (!stat) {
            return std::unexpected{std::make_error_code(std::errc::no_such_process)};
        }
    }
    known.seen = passes_;
    model::ProcessSighting sighting{
        .pid = pid,
        .started = static_cast<double>(stat->started) / ticks_per_second,
        .parent_pid = stat->parent,
        .usage = {.user = static_cast<double>(stat->user) / ticks_per_second,
                  .system = static_cast<double>(stat->system) / ticks_per_second,
                  .memory = static_cast<double>(stat->memory_pages) * page_size,
                  .threads = stat->threads,
                  .state = stat->state},
        .info = {},
        .program = {},
        .tracer_pid = {}};

    if (is_new || sighting.usage != known.sighting.usage) {
        known.active = passes_;
    }
    known.sighting = sighting;

    const bool is_renamed = known.name != stat->name;
    // One that has ended, but whose parent hasn't asked how, has no details any more. What was
    // known about it is worth more than nothing.
    const bool has_ended = stat->state == 'Z' && !is_new;
    if (has_ended || (!is_new && !is_renamed && (passes_ + pid) % kDetailPasses != 0)) {
        return sighting;
    }
    known.name = stat->name;

    auto& info = sighting.info.emplace();
    info.name = stat->name;
    if (stat->is_kernel_thread) {
        info.flags |= proto::ProcessFlags::KernelThread;
        return sighting;
    }
    read_program(known.dir.get(), sighting, info);
    // shortcut: this reads the memory of the process and waits for a lock on it, so a process that
    // is stuck in the kernel can block it, as it blocks ps; if that happens, read it elsewhere.
    std::array<char, kMaxCommand> command{};
    info.command = read_file(known.dir.get(), "cmdline", command);
    info.cwd = read_link(known.dir.get(), "cwd").value_or("");
    info.root = read_link(known.dir.get(), "root").value_or("");
    info.cgroup = parse_cgroup(read_file(known.dir.get(), "cgroup", command));
    read_rights(proc, known.dir.get(), sighting, info);
    return sighting;
}

Result<model::ProcessPass> ProcessSource::read() {
    const auto now = std::chrono::steady_clock::now().time_since_epoch();
    model::ProcessPass pass{.read_ns = static_cast<std::uint64_t>(
                                std::chrono::duration_cast<std::chrono::nanoseconds>(now).count()),
                            .processes = {}};
    ++passes_;
    const auto proc = system_.open("proc", O_RDONLY | O_DIRECTORY);
    const auto names = proc.and_then([](const UniqueFd& fd) { return read_names(fd.get()); });
    if (!names) {
        return std::unexpected{names.error()};
    }
    for (const auto& name : *names) {
        // The other names in /proc are words.
        const auto pid = common::parse_decimal<std::uint32_t>(name);
        if (!pid) {
            continue;
        }
        auto sighting = read_one(proc->get(), *pid);
        if (sighting) {
            pass.processes.push_back(std::move(*sighting));
        } else if (const auto& error = sighting.error(); !is_gone(error) &&
                                                         !is_permission_error(error) &&
                                                         error != std::errc::no_such_process) {
            return std::unexpected{error};
        }
    }
    boost::unordered::erase_if(known_,
                               [&](const auto& item) { return item.second.seen != passes_; });
    return pass;
}

void follow_processes(const SystemRoot& system, std::chrono::milliseconds interval,
                      const std::function<void(model::Batch)>& sink, const std::stop_token& stop) {
    ProcessSource source{system};
    repeat(interval, stop, [&] {
        if (auto pass = source.read()) {
            model::Batch batch;
            batch.processes = std::move(*pass);
            sink(std::move(batch));
        }
    });
}

} // namespace procpolis::sources
