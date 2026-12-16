#pragma once

#include <cstdint>
#include <optional>
#include <string_view>

// Parsers for the files in /proc/PID. Like those for facts, they only see text. The processes
// themselves write part of it: every one chooses its own name.

namespace procpolis::sources {

/// The fields of /proc/PID/stat that are used (proc_pid_stat(5)). Times are in clock ticks.
struct ProcessStat {
    std::string_view name;
    char state{};
    std::uint32_t parent{};
    bool is_kernel_thread{};
    std::uint64_t user{};
    std::uint64_t system{};
    std::uint32_t threads{};
    /// After the start of the system.
    std::uint64_t started{};
    std::uint64_t memory_pages{};
};

/// The name points into `text`.
[[nodiscard]] std::optional<ProcessStat> parse_process_stat(std::string_view text);

} // namespace procpolis::sources
