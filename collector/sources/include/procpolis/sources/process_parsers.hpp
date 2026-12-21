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
    /// 0 for threads of the kernel, and for a moment while a process ends.
    std::uint32_t group{};
    std::uint32_t session{};
    /// A device number, or 0.
    std::uint32_t terminal{};
    /// Where it ran last.
    std::uint32_t processor{};
    std::uint64_t minor_faults{};
    std::uint64_t major_faults{};
    /// How the scheduler treats it: see `policy` in the schema.
    std::uint8_t policy{};
    std::int8_t nice{};
    std::uint8_t realtime_priority{};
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
    /// Those it may run on, as a list like "0-3,8". Points into the text.
    std::string_view processors;
    /// How often the thread that this is about has given up its processor, and how often it lost
    /// it.
    std::uint64_t yielded{};
    std::uint64_t preempted{};
    /// Bytes. In RAM: its own, from files, and shared. As mapped: stack, its code, its libraries'.
    double own_memory{};
    double file_memory{};
    double shared_memory{};
    double stack{};
    double code{};
    double library_code{};
};

/// Nothing if the IDs or the capabilities are missing: 0 would mean root.
[[nodiscard]] std::optional<ProcessStatus> parse_process_status(std::string_view text);

/// The second number of /proc/PID/schedstat, in seconds: how long the thread was ready to run but
/// had to wait for a processor.
[[nodiscard]] std::optional<double> parse_waited(std::string_view text);

/// What /proc/PID/maps says about code.
struct ProcessMaps {
    /// A file with code in it. The path is as the process sees it, and points into the text.
    struct File {
        std::string_view path;
        std::uint64_t inode{};

        bool operator==(const File&) const = default;
    };
    /// Each once, in the order of the text.
    std::vector<File> code;
    /// Regions that can be written and run.
    std::uint32_t writable_code{};
};
[[nodiscard]] ProcessMaps parse_process_maps(std::string_view text);

/// The path in /proc/PID/cgroup. Empty if there is none. Points into `text`.
[[nodiscard]] std::string_view parse_cgroup(std::string_view text);

/// /proc/PID/uid_map or gid_map, as triples. Empty if all IDs mean the same outside.
[[nodiscard]] std::vector<std::uint32_t> parse_id_map(std::string_view text);

/// The number in the target of /proc/PID/ns/*, such as "net:[4026531840]".
[[nodiscard]] std::optional<std::uint32_t> parse_namespace(std::string_view target);

/// Bytes that disks had to read and write.
struct ProcessTraffic {
    std::uint64_t read{};
    std::uint64_t written{};

    bool operator==(const ProcessTraffic&) const = default;
};

/// /proc/PID/io. Nothing if one of the numbers is missing.
[[nodiscard]] std::optional<ProcessTraffic> parse_process_io(std::string_view text);

/// What an open file is, from the target of /proc/PID/fd/*: a path, or words like "socket:[4711]".
[[nodiscard]] proto::OpenKind parse_open_kind(std::string_view target);

/// The 4711 in "socket:[4711]" and "pipe:[4711]": the inode, which is the same in every process
/// that has it open. Nothing for anything else.
[[nodiscard]] std::optional<std::uint64_t> parse_link_inode(std::string_view target);

/// The name in "/memfd:name (deleted)", the target for memory without a file.
[[nodiscard]] std::string_view parse_memory_name(std::string_view target);

/// The 12 in "/dev/input/event12", an input device. Nothing for anything else.
[[nodiscard]] std::optional<std::uint32_t> parse_input_device(std::string_view target);

/// The 2 in "/dev/video2". Nothing for anything else.
[[nodiscard]] std::optional<std::uint32_t> parse_camera(std::string_view target);

/// "/dev/snd/pcmC1D0c" as 1 * 256 + 0: a device that sound is recorded from. Nothing for anything
/// else, also not for one that sound is played on ("pcmC1D0p").
[[nodiscard]] std::optional<std::uint32_t> parse_microphone(std::string_view target);

/// Whether the target of /proc/PID/fd/* is an eBPF program or map ("anon_inode:bpf-prog").
[[nodiscard]] bool is_bpf_program(std::string_view target);
[[nodiscard]] bool is_bpf_map(std::string_view target);

/// What a KVM descriptor is: a virtual machine ("anon_inode:kvm-vm") or one of its processors
/// ("anon_inode:kvm-vcpu:3"). KVM gives out one of each kind per machine and per processor.
enum class KvmPart : std::uint8_t { None, Machine, Processor };
[[nodiscard]] KvmPart parse_kvm_part(std::string_view target);

/// /proc/PID/fdinfo/N of an eBPF program: its ID and kind. Nothing if one of them is missing.
[[nodiscard]] std::optional<proto::HeldProgram> parse_bpf_program(std::string_view text);

/// Whether the target of /proc/PID/fd/* is a GPU's device file ("/dev/dri/card1", "renderD128").
[[nodiscard]] bool is_gpu_device(std::string_view target);

/// What a process has used of a GPU through one client, from /proc/PID/fdinfo/N of a GPU device
/// (Documentation/gpu/drm-usage-stats.rst). One client can be behind several descriptors.
struct GpuClient {
    /// The GPU: its PCI address (drm-pdev), and the client's number there (drm-client-id).
    std::string device;
    std::uint64_t id{};
    /// Seconds its work ran on any of the GPU's engines (drm-engine-<name>), summed.
    double busy{};
    /// Bytes of memory its buffers take up in all regions: the GPU's own (vram), and RAM that is
    /// mapped for the GPU (gtt, system). Buffers that it shares with others count for each.
    double memory{};
};

/// Nothing if the text has no drm-client-id.
[[nodiscard]] std::optional<GpuClient> parse_gpu_client(std::string_view text);

} // namespace procpolis::sources
