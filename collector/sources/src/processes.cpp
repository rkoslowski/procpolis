#include <procpolis/sources/processes.hpp>

#include "fs_ops.hpp"
#include "repeat.hpp"
#include "text.hpp"

#include <procpolis/common/parse.hpp>
#include <procpolis/common/unique_fd.hpp>
#include <procpolis/sources/life_book.hpp>

#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <climits>
#include <cstddef>
#include <cstdint>
#include <format>
#include <ranges>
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

/// Two minutes. That often, activities are read even if a process seems to have done nothing: the
/// kernel counts in steps of 10 ms, and opening a file takes less.
constexpr std::uint64_t kRefreshPasses = 240;

/// Longer command lines are cut off. Browsers are started with some of 2,000 bytes, and the kernel
/// allows 2 MB.
constexpr std::size_t kMaxCommand = 4096;

/// Enough for a thousand groups. With more, the rights stay unknown.
constexpr std::size_t kMaxStatus = 16384;

/// More than this many open files, threads or pieces of memory of one process are not looked at.
/// The limit of files is usually 1024, but a server can have a million.
constexpr std::size_t kMaxOpen = 4096;
constexpr std::size_t kMaxThreadNames = 1024;
constexpr std::size_t kMaxMemory = 256;
constexpr std::size_t kMaxHeld = 256; // input devices, and eBPF programs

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

void read_rights(int proc, int dir, const ProcessStatus& status, model::ProcessSighting& sighting,
                 proto::ProcessInfo& info) {
    std::array<char, kMaxStatus> buffer{};
    auto& rights = info.rights.emplace(status.rights);
    if (status.tracer != 0) {
        // That is a thread. /proc doesn't list threads next to processes, but it has them.
        const auto path = std::to_string(status.tracer) + "/status";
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

/// Counts the open files by kind, from where their links lead. Opening them instead could wait for
/// a device, or change something. Of eBPF programs, fdinfo tells kind and ID. The alternative,
/// copying the descriptor with pidfd_getfd() and asking bpf(BPF_OBJ_GET_INFO_BY_FD), would also
/// give the name, but the sensor would hold other processes' programs, even if only for a moment.
void read_open_files(int dir, proto::ProcessActivity& activity) {
    const UniqueFd fds{::openat(dir, "fd", O_RDONLY | O_DIRECTORY | O_CLOEXEC)};
    const auto names = fds ? read_names(fds.get()) : common::fail_errno();
    if (!names) {
        return;
    }
    activity.open.resize(static_cast<std::size_t>(proto::OpenKind::MAX) + 1);
    std::array<char, PATH_MAX> buffer; // NOLINT(*-member-init): 4 KiB of zeros for each file
    std::size_t looked_at = 0;
    // One GPU client can be behind several descriptors, such as card1 and renderD128.
    std::vector<std::pair<std::string, std::uint64_t>> gpu_clients;
    for (const std::string& name : *names) {
        auto kind = proto::OpenKind::Other;
        if (++looked_at <= kMaxOpen) {
            const ssize_t length =
                ::readlinkat(fds.get(), name.c_str(), buffer.data(), buffer.size());
            if (length < 0) {
                continue; // closed meanwhile
            }
            const std::string_view target{buffer.data(), static_cast<std::size_t>(length)};
            kind = parse_open_kind(target);
            if (kind == proto::OpenKind::Socket || kind == proto::OpenKind::Pipe) {
                if (const auto inode = parse_link_inode(target)) {
                    (kind == proto::OpenKind::Socket ? activity.sockets : activity.pipes)
                        .push_back(*inode);
                }
            }
            if (const auto camera = parse_camera(target);
                camera && activity.cameras.size() < kMaxHeld) {
                activity.cameras.push_back(*camera);
            } else if (const auto microphone = parse_microphone(target);
                       microphone && activity.microphones.size() < kMaxHeld) {
                activity.microphones.push_back(*microphone);
            } else if (const auto input = parse_input_device(target);
                       input && activity.inputs.size() < kMaxHeld) {
                activity.inputs.push_back(*input);
            } else if (is_bpf_map(target)) {
                ++activity.bpf_maps;
            } else if (const auto part = parse_kvm_part(target); part != KvmPart::None) {
                ++(part == KvmPart::Machine ? activity.virtual_machines
                                            : activity.virtual_processors);
            } else if (is_gpu_device(target) && gpu_clients.size() < kMaxHeld) {
                // amdgpu's fdinfo is about 1 KiB; the engines come last.
                std::array<char, 4096> text{};
                const UniqueFd fdinfo{
                    ::openat(dir, std::format("fdinfo/{}", name).c_str(), O_RDONLY | O_CLOEXEC)};
                if (auto client =
                        fdinfo ? parse_gpu_client(read_start(fdinfo, text)) : std::nullopt;
                    client &&
                    !std::ranges::contains(gpu_clients, std::pair{client->device, client->id})) {
                    gpu_clients.emplace_back(std::move(client->device), client->id);
                    activity.gpu_time += client->busy;
                    activity.gpu_memory += client->memory;
                }
            } else if (is_bpf_program(target) && activity.bpf_programs.size() < kMaxHeld) {
                const auto info = std::format("fdinfo/{}", name);
                std::array<char, 1024> text{};
                const UniqueFd fdinfo{::openat(dir, info.c_str(), O_RDONLY | O_CLOEXEC)};
                if (const auto program =
                        fdinfo ? parse_bpf_program(read_start(fdinfo, text)) : std::nullopt;
                    program && !std::ranges::contains(activity.bpf_programs, program->id,
                                                      &proto::HeldProgram::id)) {
                    activity.bpf_programs.push_back(*program);
                }
            }
            struct statx file{};
            if (kind == proto::OpenKind::Memory && activity.memory.size() < kMaxMemory &&
                ::statx(fds.get(), name.c_str(), AT_NO_AUTOMOUNT, STATX_INO | STATX_SIZE, &file) ==
                    0 &&
                !std::ranges::contains(activity.memory, file.stx_ino, &proto::MemoryFile::inode)) {
                activity.memory.push_back({.inode = file.stx_ino,
                                           .size = static_cast<double>(file.stx_size),
                                           .name = std::string{parse_memory_name(target)}});
            }
        }
        ++activity.open[static_cast<std::size_t>(kind)];
    }
    // A pipe has two ends, and a process can have both, or the same end twice.
    for (auto* inodes : {&activity.sockets, &activity.pipes}) {
        std::ranges::sort(*inodes);
        const auto [first, last] = std::ranges::unique(*inodes);
        inodes->erase(first, last);
    }
    for (auto* devices : {&activity.inputs, &activity.cameras, &activity.microphones}) {
        std::ranges::sort(*devices);
        const auto [first, last] = std::ranges::unique(*devices);
        devices->erase(first, last);
    }
}

/// The names of all threads, with a NUL byte after each.
std::string read_thread_names(int dir) {
    const UniqueFd tasks{::openat(dir, "task", O_RDONLY | O_DIRECTORY | O_CLOEXEC)};
    const auto threads = tasks ? read_names(tasks.get()) : common::fail_errno();
    std::string result;
    if (threads) {
        std::array<char, 64> buffer{};
        for (const std::string& thread : *threads | std::views::take(kMaxThreadNames)) {
            auto name = read_file(tasks.get(), (thread + "/comm").c_str(), buffer);
            if (name.ends_with('\n')) {
                name.remove_suffix(1);
            }
            result.append(name).push_back('\0');
        }
    }
    return result;
}

} // namespace

void ProcessSource::read_activity(Known& known, const ProcessStat& stat,
                                  const ProcessStatus& status,
                                  model::ProcessSighting& sighting) const {
    const bool is_refresh = (passes_ + sighting.pid) % kRefreshPasses == 0;
    // Two looks back, not one: the first look after it has stopped tells that it has.
    if (known.active <= known.inspected_before && !is_refresh) {
        return;
    }
    known.inspected_before = std::exchange(known.inspected, passes_);
    const int dir = known.dir.get();
    auto& activity = sighting.activity.emplace();
    std::array<char, 1024> buffer{};
    if (const auto traffic = parse_process_io(read_file(dir, "io", buffer))) {
        activity.read = static_cast<double>(traffic->read);
        activity.written = static_cast<double>(traffic->written);
    }
    activity.yielded = static_cast<double>(status.yielded);
    activity.preempted = static_cast<double>(status.preempted);
    activity.oom_score =
        common::parse_decimal<std::uint32_t>(trim(read_file(dir, "oom_score", buffer))).value_or(0);
    activity.processor = stat.processor;
    activity.minor_faults = static_cast<double>(stat.minor_faults);
    activity.major_faults = static_cast<double>(stat.major_faults);
    activity.waited = parse_waited(read_file(dir, "schedstat", buffer)).value_or(0);
    activity.own_memory = status.own_memory;
    activity.file_memory = status.file_memory;
    activity.shared_memory = status.shared_memory;
    activity.stack = status.stack;
    activity.code = status.code;
    activity.library_code = status.library_code;
    read_open_files(dir, activity);
    if (known.named_threads != stat.threads || is_refresh) {
        known.named_threads = stat.threads;
        known.thread_names = stat.threads > 1 ? read_thread_names(dir) : "";
    }
    activity.thread_names = known.thread_names;
}

std::optional<model::LoadedCode>
ProcessSource::read_code(const Known& known, const std::optional<model::FileKey>& program) {
    const UniqueFd file{::openat(known.dir.get(), "maps", O_RDONLY | O_CLOEXEC)};
    const auto text = file ? read_all(file.get()) : common::fail_errno();
    if (!text) {
        return std::nullopt; // it belongs to somebody else, or has ended
    }
    const auto maps = parse_process_maps(*text);
    model::LoadedCode code{.libraries = {}, .writable = maps.writable_code};
    constexpr std::size_t kMaxLibraries = 4096; // of one process, and four times that in all
    if (libraries_.size() > 4 * kMaxLibraries) {
        libraries_.clear();
    }
    for (const auto& [path, inode] : maps.code | std::views::take(kMaxLibraries)) {
        std::string name{path};
        auto library = libraries_.find(name);
        if (library == libraries_.end() || library->second.inode != inode) {
            const auto key = find_file(system_, name, inode);
            if (!key) {
                continue; // in a container, or replaced since
            }
            library =
                libraries_.insert_or_assign(std::move(name), Library{.inode = inode, .key = *key})
                    .first;
        }
        if (library->second.key != program) {
            code.libraries.push_back(library->second.key);
        }
    }
    return code;
}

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
        .tracer_pid = {},
        .activity = {},
        .code = {}};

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
    info.policy = stat->policy;
    info.nice = stat->nice;
    info.realtime_priority = stat->realtime_priority;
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
    info.group = stat->group;
    info.session = stat->session;
    info.terminal = stat->terminal;
    if (is_new || is_renamed) {
        known.code_settled = false;
    }
    // When it begins, once more some seconds later, and then every two minutes.
    if (is_new || is_renamed || !known.code_settled || (passes_ + pid) % kRefreshPasses == 0) {
        known.code_settled = !is_new && !is_renamed;
        sighting.code = read_code(known, sighting.program);
    }
    std::array<char, kMaxStatus> text{};
    if (const auto status = parse_process_status(read_file(known.dir.get(), "status", text))) {
        info.processors = status->processors;
        read_rights(proc, known.dir.get(), *status, sighting, info);
        read_activity(known, *stat, *status, sighting);
    }
    return sighting;
}

namespace {

model::ProcessPass begin_pass(bool partial) {
    const auto now = std::chrono::steady_clock::now().time_since_epoch();
    return {.read_ns = static_cast<std::uint64_t>(
                std::chrono::duration_cast<std::chrono::nanoseconds>(now).count()),
            .processes = {},
            .partial = partial};
}

/// The process has ended, or belongs to somebody else and is hidden. Both are normal.
bool is_gone_or_hidden(const std::error_code& error) {
    return is_gone(error) || is_permission_error(error) || error == std::errc::no_such_process;
}

} // namespace

Result<model::ProcessPass> ProcessSource::read() {
    auto pass = begin_pass(false);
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
        } else if (!is_gone_or_hidden(sighting.error())) {
            return std::unexpected{sighting.error()};
        }
    }
    boost::unordered::erase_if(known_,
                               [&](const auto& item) { return item.second.seen != passes_; });
    return pass;
}

Result<model::ProcessPass> ProcessSource::look(std::span<const std::uint32_t> pids) {
    auto pass = begin_pass(true);
    const auto proc = system_.open("proc", O_RDONLY | O_DIRECTORY);
    if (!proc) {
        return std::unexpected{proc.error()};
    }
    for (const std::uint32_t pid : pids) {
        known_[pid].active = passes_; // or it would be left alone if it sleeps
        auto sighting = read_one(proc->get(), pid);
        if (sighting) {
            pass.processes.push_back(std::move(*sighting));
        } else if (is_gone_or_hidden(sighting.error())) {
            known_.erase(pid);
            pass.gone.push_back(pid);
        } else {
            return std::unexpected{sighting.error()};
        }
    }
    return pass;
}

void ProcessSource::renew(std::uint32_t pid) {
    if (const auto known = known_.find(pid); known != known_.end()) {
        known->second.name.clear(); // a new name is a reason to read everything
        known->second.active = passes_;
    }
}

namespace {

using Clock = std::chrono::steady_clock;

/// How long events are gathered before they are sent on. The server makes 30 frames per second.
constexpr std::chrono::milliseconds kGather{25};
/// Who lives this long is looked at before the next pass. That spares us most of those who won't be
/// there any more: looking at somebody new takes a tenth of a millisecond.
constexpr std::chrono::milliseconds kSettled{100};
/// A process that has ended is there until its parent has asked how. That rarely takes longer.
constexpr std::chrono::milliseconds kBuried{20};

/// Follows processes by looking and by listening.
class LifeFollower {
public:
    LifeFollower(const SystemRoot& system, std::chrono::milliseconds interval, LifeWatch& lives)
        : source_{system}, book_{system}, interval_{interval}, lives_{lives}, lost_{lives.lost()} {}

    /// Waits until something happens or a pass is due, and returns what there is to say.
    model::Batch next() {
        auto wake = next_pass_;
        for (const auto& [pid, time] : due_) {
            wake = std::min(wake, time);
        }
        const auto wait = std::chrono::ceil<std::chrono::milliseconds>(wake - Clock::now());
        const auto events = lives_.read(std::max(wait, std::chrono::milliseconds{0}));
        if (!events) {
            throw std::system_error{events.error(), "reading what the kernel reports"};
        }
        model::Batch batch;
        const auto now = Clock::now();
        for (const Life& life : *events) {
            book_.note(life, batch.pulses);
            schedule(life, now);
        }
        if (const auto lost = lives_.lost(); lost != lost_) {
            batch.pulses.lost = static_cast<std::uint32_t>(lost - lost_);
            lost_ = lost;
            book_.forget();
        }
        if (now >= next_pass_) {
            next_pass_ = now + interval_;
            due_.clear();
            if (auto pass = source_.read()) {
                std::ranges::for_each(pass->processes,
                                      [&](const auto& process) { book_.learn(process); });
                batch.processes = std::move(*pass);
            }
        } else if (const auto pids = take_due(now); !pids.empty()) {
            if (auto pass = source_.look(pids)) {
                batch.processes = std::move(*pass);
            }
        }
        return batch;
    }

private:
    void schedule(const Life& life, Clock::time_point now) {
        if (!std::holds_alternative<Exit>(life.event)) {
            source_.renew(life.pid);
            due_.insert_or_assign(life.pid, now + kSettled);
        } else if (source_.knows(life.pid)) {
            due_.insert_or_assign(life.pid, now + kBuried);
        } else {
            due_.erase(life.pid); // it came and went, and nobody has to know more
        }
    }

    std::vector<std::uint32_t> take_due(Clock::time_point now) {
        std::vector<std::uint32_t> pids;
        boost::unordered::erase_if(due_, [&](const auto& item) {
            const bool is_due = item.second <= now;
            if (is_due) {
                pids.push_back(item.first);
            }
            return is_due;
        });
        return pids;
    }

    ProcessSource source_;
    LifeBook book_;
    std::chrono::milliseconds interval_;
    LifeWatch& lives_;
    std::uint64_t lost_;
    Clock::time_point next_pass_{Clock::now()};
    /// When to look at whom, if no pass comes first.
    boost::unordered_flat_map<std::uint32_t, Clock::time_point> due_;
};

/// Whether those who live short can be seen: without this, a city without them looks complete.
model::Batch say_whether_watched(bool watched) {
    model::Batch batch;
    batch.facts.push_back(
        {.name = "lives",
         .read_ns = begin_pass(false).read_ns,
         .entries = {{.item = "", .key = "watched", .number = watched ? 1.0 : 0.0, .text = ""}}});
    return batch;
}

} // namespace

void follow_processes(const SystemRoot& system, std::chrono::milliseconds interval,
                      LifeWatch* lives, const std::function<void(model::Batch)>& sink,
                      const std::stop_token& stop) {
    sink(say_whether_watched(lives != nullptr));
    if (lives != nullptr) {
        lives->turn(true);
        LifeFollower follower{system, interval, *lives};
        repeat(kGather, stop, [&] {
            if (auto batch = follower.next(); batch != model::Batch{}) {
                sink(std::move(batch));
            }
        });
        lives->turn(false);
        return;
    }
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
