#include <procpolis/sensor/options.hpp>

#include <procpolis/common/parse.hpp>

#include <cstddef>
#include <cstdint>
#include <format>

namespace procpolis::sensor {

std::expected<Options, std::string> parse_options(std::span<const std::string_view> args) {
    Options options;
    for (std::size_t i = 0; i < args.size(); ++i) {
        const std::string_view arg = args[i];
        if (arg == "--help" || arg == "-h") {
            options.help = true;
            continue;
        }
        if (arg == "--syscalls") {
            options.syscalls = true;
            continue;
        }
        if (arg == "--accesses") {
            options.accesses = true;
            continue;
        }
        if (arg != "--root" && arg != "--exclude" && arg != "--socket" && arg != "--user" &&
            arg != "--view-of") {
            return std::unexpected{std::format("unknown option: {}", arg)};
        }
        if (i + 1 == args.size()) {
            return std::unexpected{std::format("{} needs a value", arg)};
        }
        const std::string_view value = args[++i];
        if (arg == "--root") {
            options.roots.emplace_back(value);
        } else if (arg == "--exclude") {
            options.excludes.emplace_back(value);
        } else if (arg == "--socket") {
            options.socket = value;
        } else if (arg == "--view-of") {
            options.view_of = common::parse_decimal<std::uint32_t>(value);
            if (options.view_of.value_or(0) == 0) {
                return std::unexpected{std::format("--view-of takes a process ID, got: {}", value)};
            }
        } else {
            options.user = common::parse_decimal<uid_t>(value);
            if (!options.user) {
                return std::unexpected{std::format("--user takes a user ID, got: {}", value)};
            }
        }
    }
    if (options.roots.empty() && !options.help) {
        return std::unexpected{"give at least one --root, the directory tree to show"};
    }
    return options;
}

std::string_view usage() noexcept {
    return "usage: procpolis-sensor --root DIR... [--exclude PATH]... [--socket PATH] [--user ID]\n"
           "                        [--view-of PID] [--syscalls] [--accesses]\n"
           "\n"
           "Reads the state of this system and sends it to procpolis-server, which shows it.\n"
           "\n"
           "  --root DIR      look at this directory tree; repeat it for several trees\n"
           "  --exclude PATH  treat this file or directory as if it didn't exist. Needed for the\n"
           "                  folder with the recordings of the server: each change in it would "
           "be\n"
           "                  recorded, which changes it again\n"
           "  --socket PATH   wait for the server here (default /run/procpolis/sensor.sock)\n"
           "  --user ID       serve only this user (default: the one who runs the sensor)\n"
           "  --view-of PID   see the files as this process does. For a service with mounts of its "
           "own;\n"
           "                  needs CAP_SYS_CHROOT and CAP_SYS_PTRACE\n"
           "  --syscalls      count the system calls of all programs, by kind. Every call then "
           "takes about\n"
           "                  50 nanoseconds longer. Needs CAP_BPF and CAP_PERFMON\n"
           "  --accesses      tell which process reads or writes which file. Every read() and "
           "write()\n"
           "                  then takes a little longer. Needs CAP_BPF and CAP_PERFMON\n"
           "  -h, --help      show this help\n";
}

} // namespace procpolis::sensor
