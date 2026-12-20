#include <procpolis/sources/process_parsers.hpp>

#include "text.hpp"

#include <procpolis/common/parse.hpp>

#include <algorithm>
#include <array>
#include <charconv>
#include <cstddef>
#include <span>
#include <system_error>
#include <utility>

namespace procpolis::sources {

std::optional<ProcessStat> parse_process_stat(std::string_view text) {
    // "42 (name) S 1 42 …". The name can contain blanks, parentheses and line breaks, so it ends
    // at the last parenthesis of the text, not at the first one.
    const auto open = text.find('(');
    const auto close = text.rfind(')');
    if (open == std::string_view::npos || close == std::string_view::npos || close < open) {
        return std::nullopt;
    }
    constexpr std::size_t kFirst = 3; // the manual counts from 1, and the name is the second field
    std::array<std::string_view, 39 - kFirst + 1> fields;
    auto rest = text.substr(close + 1);
    for (auto& field : fields) {
        field = take_word(rest);
    }
    const auto field = [&](std::size_t number) { return fields.at(number - kFirst); };
    const auto parent = common::parse_decimal<std::uint32_t>(field(4));
    const auto flags = common::parse_decimal<std::uint32_t>(field(9));
    const auto user = common::parse_decimal<std::uint64_t>(field(14));
    const auto system = common::parse_decimal<std::uint64_t>(field(15));
    const auto threads = common::parse_decimal<std::uint32_t>(field(20));
    const auto started = common::parse_decimal<std::uint64_t>(field(22));
    const auto memory = common::parse_decimal<std::uint64_t>(field(24));
    const auto processor = common::parse_decimal<std::uint32_t>(field(39));
    const auto is_letter = [](char c) { return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'); };
    if (field(3).size() != 1 || !is_letter(field(3).front()) || !parent || !flags || !user ||
        !system || !threads || !started || !memory || !processor) {
        return std::nullopt;
    }
    // Both are -1 while the kernel removes the process.
    const auto group = common::parse_decimal<std::uint32_t>(field(5)).value_or(0);
    const auto session = common::parse_decimal<std::uint32_t>(field(6)).value_or(0);
    const auto terminal = common::parse_decimal<std::uint32_t>(field(7)).value_or(0);
    constexpr std::uint32_t kKernelThread = 0x00200000; // PF_KTHREAD in linux/sched.h
    return ProcessStat{.name = text.substr(open + 1, close - open - 1),
                       .state = field(3).front(),
                       .parent = *parent,
                       .is_kernel_thread = (*flags & kKernelThread) != 0,
                       .user = *user,
                       .system = *system,
                       .threads = *threads,
                       .started = *started,
                       .memory_pages = *memory,
                       .group = group,
                       .session = session,
                       .terminal = terminal,
                       .processor = *processor};
}

namespace {

/// Reads as many numbers as there is room for. False if one is missing or isn't one.
bool read_numbers(std::string_view text, std::span<std::uint32_t> numbers) {
    return std::ranges::all_of(numbers, [&](std::uint32_t& number) {
        const auto value = common::parse_decimal<std::uint32_t>(take_word(text));
        number = value.value_or(0);
        return value.has_value();
    });
}

bool read_mask(std::string_view text, std::uint64_t& mask) {
    constexpr int kHexadecimal = 16;
    const char* end = std::to_address(text.end());
    const auto result = std::from_chars(std::to_address(text.begin()), end, mask, kHexadecimal);
    return result.ec == std::errc{} && result.ptr == end;
}

} // namespace

std::optional<ProcessStatus> parse_process_status(std::string_view text) {
    ProcessStatus status;
    proto::ProcessRights& rights = status.rights;
    int found = 0;
    // The name comes first, but the kernel escapes line breaks in it. So it can't fake a line.
    each_line(text, [&](std::string_view line) {
        const auto key = take_until(line, ":");
        const auto value = trim(line);
        const auto number = [&] { return common::parse_decimal<std::uint32_t>(value).value_or(0); };
        const auto count = [&] { return common::parse_decimal<std::uint64_t>(value).value_or(0); };
        if (key == "Uid") {
            found += read_numbers(value, rights.uids) ? 1 : 0;
        } else if (key == "Gid") {
            found += read_numbers(value, rights.gids) ? 1 : 0;
        } else if (key == "Groups") {
            for (auto rest = value; !rest.empty();) {
                if (const auto group = common::parse_decimal<std::uint32_t>(take_word(rest))) {
                    rights.groups.push_back(*group);
                }
            }
        } else if (key == "CapEff") {
            found += read_mask(value, rights.cap_effective) ? 1 : 0;
        } else if (key == "CapPrm") {
            found += read_mask(value, rights.cap_permitted) ? 1 : 0;
        } else if (key == "CapInh") {
            found += read_mask(value, rights.cap_inheritable) ? 1 : 0;
        } else if (key == "CapBnd") {
            found += read_mask(value, rights.cap_bounding) ? 1 : 0;
        } else if (key == "CapAmb") {
            found += read_mask(value, rights.cap_ambient) ? 1 : 0;
        } else if (key == "NoNewPrivs") {
            rights.no_new_privs = value == "1";
        } else if (key == "Seccomp") {
            rights.seccomp = value == "0"   ? proto::SeccompMode::None
                             : value == "1" ? proto::SeccompMode::Strict
                                            : proto::SeccompMode::Filter;
        } else if (key == "Seccomp_filters") {
            rights.seccomp_filters = number();
        } else if (key == "TracerPid") {
            status.tracer = number();
        } else if (key == "Tgid") {
            status.pid = number();
        } else if (key == "Cpus_allowed_list") {
            status.processors = value;
        } else if (key == "voluntary_ctxt_switches") {
            status.yielded = count();
        } else if (key == "nonvoluntary_ctxt_switches") {
            status.preempted = count();
        }
    });
    constexpr int kRequired = 7;
    return found == kRequired ? std::optional{std::move(status)} : std::nullopt;
}

std::string_view parse_cgroup(std::string_view text) {
    // One line for each hierarchy. Number 0 is the only one that systemd still uses. The kernel
    // refuses groups with a line break in their name, so that this stays readable.
    constexpr std::string_view kUnified = "0::";
    std::string_view path;
    each_line(text, [&](std::string_view line) {
        if (line.starts_with(kUnified)) {
            path = line.substr(kUnified.size());
        }
    });
    return path;
}

std::vector<std::uint32_t> parse_id_map(std::string_view text) {
    std::vector<std::uint32_t> map;
    each_line(text, [&](std::string_view line) {
        std::array<std::uint32_t, 3> range{};
        if (read_numbers(line, range)) {
            map.insert(map.end(), range.begin(), range.end());
        }
    });
    static const std::vector<std::uint32_t> all_the_same{0, 0, 0xffffffff};
    return map == all_the_same ? std::vector<std::uint32_t>{} : map;
}

std::optional<std::uint32_t> parse_namespace(std::string_view target) {
    const auto open = target.find('[');
    if (open == std::string_view::npos || !target.ends_with(']')) {
        return std::nullopt;
    }
    return common::parse_decimal<std::uint32_t>(target.substr(open + 1, target.size() - open - 2));
}

std::optional<ProcessTraffic> parse_process_io(std::string_view text) {
    std::optional<std::uint64_t> read;
    std::optional<std::uint64_t> written;
    each_line(text, [&](std::string_view line) {
        // rchar and wchar count what the program asked for, whether or not a disk was needed.
        const auto key = take_until(line, ":");
        if (key == "read_bytes") {
            read = common::parse_decimal<std::uint64_t>(trim(line));
        } else if (key == "write_bytes") {
            written = common::parse_decimal<std::uint64_t>(trim(line));
        }
    });
    return read && written ? std::optional{ProcessTraffic{.read = *read, .written = *written}}
                           : std::nullopt;
}

namespace {

constexpr std::string_view kMemory = "/memfd:";

} // namespace

proto::OpenKind parse_open_kind(std::string_view target) {
    using proto::OpenKind;
    // The order matters for paths: the special ones come first.
    static constexpr auto kKinds = std::to_array<std::pair<std::string_view, OpenKind>>({
        {"socket:", OpenKind::Socket},
        {"pipe:", OpenKind::Pipe},
        {"anon_inode:[eventfd]", OpenKind::Event},
        {"anon_inode:[eventpoll]", OpenKind::Poll},
        {"anon_inode:[timerfd]", OpenKind::Timer},
        {"anon_inode:[signalfd]", OpenKind::Signal},
        {"anon_inode:[pidfd]", OpenKind::Process},
        {"anon_inode:inotify", OpenKind::Watch},
        {"anon_inode:[fanotify]", OpenKind::Watch},
        {"anon_inode:[io_uring]", OpenKind::Ring},
        {kMemory, OpenKind::Memory},
        {"/dev/shm/", OpenKind::File},
        {"/dev/", OpenKind::Device},
        {"/", OpenKind::File},
    });
    const auto* const kind = std::ranges::find_if(
        kKinds, [&](std::string_view start) { return target.starts_with(start); },
        &std::pair<std::string_view, OpenKind>::first);
    return kind == kKinds.end() ? OpenKind::Other : kind->second;
}

std::optional<std::uint64_t> parse_link_inode(std::string_view target) {
    for (const std::string_view kind : {"socket:[", "pipe:["}) {
        if (target.starts_with(kind) && target.ends_with(']')) {
            return common::parse_decimal<std::uint64_t>(
                target.substr(kind.size(), target.size() - kind.size() - 1));
        }
    }
    return std::nullopt;
}

std::string_view parse_memory_name(std::string_view target) {
    constexpr std::string_view kMark = " (deleted)"; // always there: it never had a place
    if (!target.starts_with(kMemory)) {
        return {};
    }
    target.remove_prefix(kMemory.size());
    if (target.ends_with(kMark)) {
        target.remove_suffix(kMark.size());
    }
    return target;
}

std::optional<std::uint32_t> parse_input_device(std::string_view target) {
    constexpr std::string_view kInput = "/dev/input/event";
    return target.starts_with(kInput)
               ? common::parse_decimal<std::uint32_t>(target.substr(kInput.size()))
               : std::nullopt;
}

bool is_bpf_program(std::string_view target) {
    return target == "anon_inode:bpf-prog";
}

bool is_bpf_map(std::string_view target) {
    return target == "anon_inode:bpf-map";
}

KvmPart parse_kvm_part(std::string_view target) {
    if (target == "anon_inode:kvm-vm") {
        return KvmPart::Machine;
    }
    return target.starts_with("anon_inode:kvm-vcpu:") ? KvmPart::Processor : KvmPart::None;
}

std::optional<proto::HeldProgram> parse_bpf_program(std::string_view text) {
    // "pos:\t0\nflags:\t02000002\n…prog_type:\t8\n…prog_id:\t42\n…"
    std::optional<std::uint32_t> kind;
    std::optional<std::uint32_t> id;
    each_line(text, [&](std::string_view line) {
        const auto key = take_until(line, ":");
        if (key == "prog_type") {
            kind = common::parse_decimal<std::uint32_t>(trim(line));
        } else if (key == "prog_id") {
            id = common::parse_decimal<std::uint32_t>(trim(line));
        }
    });
    return kind && id ? std::optional{proto::HeldProgram{.id = *id, .kind = *kind}} : std::nullopt;
}

bool is_gpu_device(std::string_view target) {
    return target.starts_with("/dev/dri/");
}

std::optional<GpuClient> parse_gpu_client(std::string_view text) {
    // "drm-client-id:\t32\ndrm-pdev:\t0000:c4:00.0\ndrm-resident-vram:\t341032 KiB\n…
    //  drm-engine-gfx:\t868778407395 ns\n"
    GpuClient client;
    std::optional<std::uint64_t> id;
    double resident = 0;
    double older = 0; // drm-memory-<region>, which kernels before 6.9 print instead
    bool has_resident = false;
    each_line(text, [&](std::string_view line) {
        const auto key = take_until(line, ":");
        const auto value = trim(line);
        const auto number = trim(value.substr(0, value.find(' ')));
        const auto unit = trim(value.substr(number.size()));
        const auto amount = common::parse_decimal<std::uint64_t>(number);
        if (key == "drm-client-id") {
            id = amount;
        } else if (key == "drm-pdev") {
            client.device = value;
        } else if (!amount) {
            return;
        } else if (key.starts_with("drm-engine-") && !key.starts_with("drm-engine-capacity-") &&
                   unit == "ns") {
            constexpr double kNanoseconds = 1e9;
            client.busy += static_cast<double>(*amount) / kNanoseconds;
        } else if (key.starts_with("drm-resident-") || key.starts_with("drm-memory-")) {
            constexpr double kKibi = 1024;
            const double factor = unit.empty() || unit == "B" ? 1
                                  : unit == "KiB"             ? kKibi
                                  : unit == "MiB"             ? kKibi * kKibi
                                                              : 0;
            const bool is_resident = key.starts_with("drm-resident-");
            has_resident = has_resident || is_resident;
            (is_resident ? resident : older) += static_cast<double>(*amount) * factor;
        }
    });
    if (!id) {
        return std::nullopt;
    }
    client.id = *id;
    client.memory = has_resident ? resident : older;
    return client;
}

} // namespace procpolis::sources
