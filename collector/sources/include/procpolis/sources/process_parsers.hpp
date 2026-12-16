#pragma once

#include <procpolis/proto/messages.hpp>

#include <cstdint>
#include <optional>
#include <string_view>
#include <vector>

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

/// The fields of /proc/PID/status that are used (proc_pid_status(5)).
struct ProcessStatus {
    /// Differs from the number in the path if that is one of its threads.
    std::uint32_t pid{};
    /// The thread that watches it.
    std::uint32_t tracer{};
    /// Without what is in other files: label, namespaces and maps.
    proto::ProcessRights rights;
};

/// Nothing if the IDs or the capabilities are missing: 0 would mean root.
[[nodiscard]] std::optional<ProcessStatus> parse_process_status(std::string_view text);

/// The path in /proc/PID/cgroup. Empty if there is none. Points into `text`.
[[nodiscard]] std::string_view parse_cgroup(std::string_view text);

/// /proc/PID/uid_map or gid_map, as triples. Empty if all IDs mean the same outside.
[[nodiscard]] std::vector<std::uint32_t> parse_id_map(std::string_view text);

/// The number in the target of /proc/PID/ns/*, such as "net:[4026531840]".
[[nodiscard]] std::optional<std::uint32_t> parse_namespace(std::string_view target);

} // namespace procpolis::sources
