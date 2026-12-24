#pragma once

#include <procpolis/proto/label.hpp>
#include <procpolis/proto/procpolis_generated.h>
#include <procpolis/proto/schema_hash.hpp>

#include <array>
#include <cstddef>
#include <cstdint>
#include <expected>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace procpolis::proto {

/// Bumped only for breaking changes, which also need an ADR (schema/README.md).
inline constexpr std::uint16_t kProtocolVersion = 1;

/// The largest message a client may send (ADR 0006).
inline constexpr std::size_t kMaxClientMessageBytes = std::size_t{4} * 1024;

/// The largest message a client or a tool accepts from a server or a recording. Far above any real
/// one. Must match MAX_MESSAGE_BYTES in web/src/protocol/reader.ts.
inline constexpr std::size_t kMaxServerMessageBytes = std::size_t{64} << 20U;

/// The largest part of a keyframe (ADR 0003).
inline constexpr std::size_t kMaxKeyframeChunkBytes = std::size_t{1} << 20U;

/// An encoded, size-prefixed message, ready for the wire or a recording.
using Bytes = std::vector<std::uint8_t>;

/// Privileges an executable grants (schema: FileCapabilities). All zero if it has none.
struct Capabilities {
    std::uint64_t permitted{};
    std::uint64_t inheritable{};
    std::uint32_t root_uid{};
    bool effective{};

    bool operator==(const Capabilities&) const = default;
};

/// The POSIX ACLs of an entity (schema: FileAcl). Both lists are empty for almost every file.
struct Acl {
    struct Entry {
        AclTag tag{};
        std::uint8_t permissions{};
        std::uint32_t id{};

        bool operator==(const Entry&) const = default;
    };

    // NOLINTBEGIN(readability-redundant-member-init): as in FsMeta
    std::vector<Entry> access{};
    std::vector<Entry> defaults{};
    // NOLINTEND(readability-redundant-member-init)

    [[nodiscard]] bool empty() const { return access.empty() && defaults.empty(); }
    bool operator==(const Acl&) const = default;
};

/// What the kernel reports about an inode, in the types the wire uses. The scanner fills it, the
/// model stores it and the encoder reads it, so a new field is added once.
/// What a file that can be run is (schema: FileProgram).
struct ProgramInfo {
    ContentKind kind{ContentKind::Other};
    /// Scripts only. Raw bytes.
    std::string interpreter{}; // NOLINT(readability-redundant-member-init): as in FsMeta
    /// Programs and libraries only.
    ElfHardening hardening{};

    bool operator==(const ProgramInfo&) const = default;
};

struct FsMeta {
    EntityKind kind{EntityKind::Unknown};
    FsAttrs attrs{};
    std::uint32_t mode{};
    std::uint32_t uid{};
    std::uint32_t gid{};
    std::uint32_t links{};
    double size{};
    double allocated{};
    double mtime{};
    double inode{};
    // With {}, because GCC otherwise warns about every initializer that leaves these two out.
    // NOLINTBEGIN(readability-redundant-member-init)
    /// Where a symlink points. Raw bytes.
    std::string target{};
    Capabilities capabilities{};
    /// SELinux label.
    Label label{};
    Acl acl{};
    /// Names of the extended attributes that no other field shows, each ending with a NUL byte.
    std::string xattrs{};
    /// Only for what was looked at: see FileProgram.
    std::optional<ProgramInfo> program{};
    // NOLINTEND(readability-redundant-member-init)

    bool operator==(const FsMeta&) const = default;
};

/// One filesystem entity, as the encoder takes it.
struct FsEntity {
    std::uint32_t id{};
    std::uint32_t parent{};
    FsMeta meta;
    /// Raw name bytes, no encoding assumed. string_view is used as a byte view here.
    std::string_view name;

    bool operator==(const FsEntity&) const = default;
};

/// How much of the filesystem is followed live (schema: FsCoverage).
struct Coverage {
    bool scanning{};
    std::uint32_t unwatched{};

    bool operator==(const Coverage&) const = default;
};

/// One mounted filesystem (schema: Mount). The strings are raw bytes.
struct MountEntry {
    std::uint32_t id{};
    std::uint32_t parent{};
    std::string point;
    std::string root;
    std::string fs_type;
    std::string source;
    std::string options;
    bool read_only{};
    double total{};
    double free{};
    double available{};
    bool fs_read_only{};

    bool operator==(const MountEntry&) const = default;
};

/// One fact about the system (schema: Fact). It is text if `text` isn't empty, else a number.
struct FactEntry {
    std::string item;
    std::string key;
    double number{};
    std::string text;
    FactUnit unit{};
    bool counter{};

    bool operator==(const FactEntry&) const = default;
};

/// What one reader found at one moment (schema: FactGroup).
struct Facts {
    std::string name;
    std::uint64_t read_ns{};
    std::vector<FactEntry> entries;

    bool operator==(const Facts&) const = default;
};

/// cgroup, ipc, mnt, net, pid, time, user, uts.
inline constexpr std::size_t kNamespaceKinds = 8;

/// What a process may do (schema: Rights).
struct ProcessRights {
    std::array<std::uint32_t, 4> uids{};
    std::array<std::uint32_t, 4> gids{};
    std::vector<std::uint32_t> groups;
    std::uint64_t cap_effective{};
    std::uint64_t cap_permitted{};
    std::uint64_t cap_inheritable{};
    std::uint64_t cap_bounding{};
    std::uint64_t cap_ambient{};
    bool no_new_privs{};
    SeccompMode seccomp{};
    std::uint32_t seccomp_filters{};
    std::string label;
    std::vector<std::uint32_t> namespaces;
    std::vector<std::uint32_t> uid_map;
    std::vector<std::uint32_t> gid_map;

    bool operator==(const ProcessRights&) const = default;
};

/// What hardly changes while a process runs (schema: Process). The strings are raw bytes.
struct ProcessInfo {
    ProcessFlags flags{};
    // NOLINTBEGIN(readability-redundant-member-init): as in FsMeta
    std::string name{};
    std::string command{};
    std::string exe{};
    std::string cwd{};
    std::string root{};
    std::optional<ProcessRights> rights{};
    std::string cgroup{};
    std::uint32_t group{};
    std::uint32_t session{};
    std::uint32_t terminal{};
    std::string processors{};
    // NOLINTEND(readability-redundant-member-init)
    std::uint8_t policy{};
    std::int8_t nice{};
    std::uint8_t realtime_priority{};

    bool operator==(const ProcessInfo&) const = default;
};

/// One process, as the encoder takes it.
struct ProcessEntity {
    std::uint32_t id{};
    std::uint32_t parent{};
    std::uint32_t program{};
    std::uint32_t pid{};
    double started{};
    ProcessInfo info;
    std::uint32_t tracer{};
    /// IDs of files, each once, sorted.
    // NOLINTNEXTLINE(readability-redundant-member-init): as in FsMeta
    std::vector<std::uint32_t> libraries{};
    std::uint32_t writable_code{};

    bool operator==(const ProcessEntity&) const = default;
};

/// What a process uses (schema: ProcessStats).
struct Usage {
    double user{};
    double system{};
    double memory{};
    std::uint32_t threads{};
    char state{};

    bool operator==(const Usage&) const = default;
};

struct UsageEntry {
    std::uint32_t id{};
    Usage usage;

    bool operator==(const UsageEntry&) const = default;
};

/// One pass over all processes.
struct UsagePass {
    std::uint64_t read_ns{};
    std::vector<UsageEntry> entries;

    bool operator==(const UsagePass&) const = default;
};

/// Memory with a descriptor (schema: SharedMemory).
struct MemoryFile {
    std::uint64_t inode{};
    double size{};
    std::string name;

    bool operator==(const MemoryFile&) const = default;
};

/// An eBPF program that a process holds (schema: BpfProgram).
struct HeldProgram {
    std::uint32_t id{};
    std::uint32_t kind{};

    bool operator==(const HeldProgram&) const = default;
};

/// What a process has done, and what it has open (schema: Activity).
struct ProcessActivity {
    std::uint32_t id{};
    std::uint64_t read_ns{};
    // NOLINTBEGIN(readability-redundant-member-init): as in FsMeta
    std::optional<double> read{};
    std::optional<double> written{};
    double yielded{};
    double preempted{};
    std::uint32_t oom_score{};
    std::uint32_t processor{};
    /// Indexed by OpenKind. Empty if it isn't known.
    std::vector<std::uint32_t> open{};
    std::vector<MemoryFile> memory{};
    std::string thread_names{};
    /// Inodes, each once, sorted.
    std::vector<std::uint64_t> sockets{};
    std::vector<std::uint64_t> pipes{};
    /// N of /dev/input/eventN, each once, sorted.
    std::vector<std::uint32_t> inputs{};
    std::vector<HeldProgram> bpf_programs{};
    std::uint32_t bpf_maps{};
    /// KVM virtual machines it runs, and their processors.
    std::uint32_t virtual_machines{};
    std::uint32_t virtual_processors{};
    /// Seconds its work ran on GPUs, and bytes of memory its GPU buffers take up.
    double gpu_time{};
    double gpu_memory{};
    double minor_faults{};
    double major_faults{};
    double waited{};
    double own_memory{};
    double file_memory{};
    double shared_memory{};
    double stack{};
    double code{};
    double library_code{};
    /// N of /dev/videoN, and x * 256 + y of /dev/snd/pcmCxDyc. Each once, sorted.
    std::vector<std::uint32_t> cameras{};
    std::vector<std::uint32_t> microphones{};
    // NOLINTEND(readability-redundant-member-init)

    bool operator==(const ProcessActivity&) const = default;
};

/// One socket (schema: Socket). The addresses are raw bytes: 4 or 16 for IP, a name for Unix.
struct SocketInfo {
    /// 0 where it comes from the sensor: only the model hands out IDs.
    std::uint32_t id{};
    std::uint64_t inode{};
    SocketKind kind{};
    std::uint8_t state{};
    // NOLINTBEGIN(readability-redundant-member-init): as in FsMeta
    std::string local{};
    std::uint16_t local_port{};
    std::string remote{};
    std::uint16_t remote_port{};
    std::string path{};
    // NOLINTEND(readability-redundant-member-init)
    std::uint64_t peer{};
    std::uint32_t user{};
    std::uint32_t receive_queue{};
    std::uint32_t send_queue{};
    std::uint32_t rtt{};
    std::uint32_t retransmits{};
    std::uint64_t sent{};
    std::uint64_t received{};

    bool operator==(const SocketInfo&) const = default;
};

/// A process started a program (schema: ProgramStart).
struct Start {
    std::uint32_t program{};
    std::string path;
    std::uint32_t parent{};

    bool operator==(const Start&) const = default;
};

/// A process ended (schema: ProcessExit).
struct End {
    std::uint32_t program{};
    std::string path;
    std::uint32_t process{};
    std::int32_t status{};
    double lasted{};

    bool operator==(const End&) const = default;
};

/// SELinux refused something (schema: Denial). Texts are raw bytes.
struct Denial {
    /// Model ID; 0 until the model has found the process by `pid`.
    std::uint32_t process{};
    std::uint32_t pid{};
    // NOLINTBEGIN(readability-redundant-member-init): as in FsMeta
    std::string command{};
    std::string permissions{};
    std::string target_class{};
    std::string source{};
    std::string target{};
    std::string name{};
    // NOLINTEND(readability-redundant-member-init)
    bool permissive{};
    bool from_program{};

    bool operator==(const Denial&) const = default;
};

/// A process got a signal (schema: SignalSent). Texts are raw bytes.
struct Signal {
    /// These model IDs are 0 until the model has found them by the pids.
    std::uint32_t process{};
    std::uint32_t pid{};
    std::string command{}; // NOLINT(readability-redundant-member-init): as in FsMeta
    std::uint32_t program{};
    std::uint32_t number{};
    SignalCause cause{};
    std::uint32_t sender{};
    std::uint32_t sender_pid{};
    std::string sender_command{}; // NOLINT(readability-redundant-member-init): as in FsMeta

    bool operator==(const Signal&) const = default;
};

/// A process read or wrote a file (schema: FileAccess).
struct Access {
    std::uint32_t file{};
    std::uint32_t process{};
    bool written{};

    bool operator==(const Access&) const = default;
};

/// What happened, in contrast to everything else here, which is what is (schema: Pulses).
struct Happened {
    std::vector<Start> starts;
    std::vector<End> ends;
    std::uint32_t lost{};
    // NOLINTBEGIN(readability-redundant-member-init): as in FsMeta
    std::vector<Denial> denials{};
    std::vector<Signal> signals{};
    std::uint32_t lost_signals{};
    std::vector<Access> accesses{};
    // NOLINTEND(readability-redundant-member-init)

    [[nodiscard]] bool empty() const { return *this == Happened{}; }
    bool operator==(const Happened&) const = default;
};

/// Everything there is at one moment, whether it comes from the world model or from a recording.
/// The names of the entities point into whatever it was taken from.
struct Snapshot {
    std::vector<FsEntity> entities;
    Coverage coverage;
    std::vector<MountEntry> mounts;
    /// Sorted by name.
    std::vector<Facts> facts;
    std::vector<ProcessEntity> processes;
    /// Of every process. Nothing if nobody looked for processes yet.
    std::optional<UsagePass> usage;
    std::vector<ProcessActivity> activities;
    std::vector<SocketInfo> sockets;
};

/// Everything that changed in one tick.
struct Delta {
    std::vector<FsEntity> changed;
    std::vector<std::uint32_t> deleted;
    std::optional<Coverage> coverage;
    /// The complete table, if anything in it changed.
    std::optional<std::vector<MountEntry>> mounts;
    /// Complete groups, but only those that changed.
    std::vector<Facts> facts;
    std::vector<ProcessEntity> processes;
    std::vector<std::uint32_t> ended;
    /// Only of those processes for which it changed.
    std::optional<UsagePass> usage;
    std::vector<ProcessActivity> activities;
    Happened happened;
    /// New or different.
    std::vector<SocketInfo> sockets;
    std::vector<std::uint32_t> closed;

    bool operator==(const Delta&) const = default;
};

/// A frame as the program uses it.
struct FrameContent {
    std::uint64_t tick{};
    std::uint64_t mono_ns{};
    std::int64_t wall_ns{};
    FrameFlags flags{};
    /// What changed or, in a keyframe, what there is. The names point into the message.
    Delta delta;
};

[[nodiscard]] Bytes encode_auth(std::string_view token);
[[nodiscard]] Bytes encode_hello();
[[nodiscard]] Bytes encode_error(ErrorCode code, std::string_view message);

/// The full state as one or more frames of at most kMaxKeyframeChunkBytes, so the browser can draw
/// the city while it arrives. All carry the flag Keyframe, the last one also KeyframeEnd.
[[nodiscard]] std::vector<Bytes> encode_keyframe(std::uint64_t tick, const Snapshot& state);

/// One live frame.
[[nodiscard]] Bytes encode_delta(std::uint64_t tick, const Delta& delta);

/// A frame that was read before, with its own times and flags instead of those of now.
[[nodiscard]] Bytes encode_again(const FrameContent& frame);

enum class DecodeError : std::uint8_t {
    TooSmall,     ///< Shorter than a size prefix plus a root offset.
    TooLarge,     ///< Longer than the caller allows.
    SizeMismatch, ///< The size prefix doesn't match the received length.
    Invalid,      ///< The FlatBuffers Verifier rejected it (bad offsets, wrong identifier, ...).
};

[[nodiscard]] std::string_view to_string(DecodeError error) noexcept;

/// Checks an untrusted size-prefixed message and returns a view into it.
///
/// Nothing in `bytes` is touched beyond what the Verifier has checked. The returned pointer is
/// valid only as long as `bytes` is.
[[nodiscard]] std::expected<const Message*, DecodeError> decode(std::span<const std::uint8_t> bytes,
                                                                std::size_t max_size);

/// Reads a frame that decode() has accepted. Returns nothing if its columns don't fit together.
[[nodiscard]] std::optional<FrameContent> read_frame(const Frame& frame);

} // namespace procpolis::proto
