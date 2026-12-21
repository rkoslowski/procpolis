#pragma once

#include <procpolis/proto/messages.hpp>

#include <boost/container_hash/hash.hpp>

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

// What sources tell the model. Sources speak in natural keys; only the model hands out entity IDs.

namespace procpolis::model {

/// Identifies an inode for as long as it exists. The birth time tells a new file apart from a
/// deleted one whose inode number was reused; it is 0 on filesystems that don't record it.
struct FileKey {
    std::uint64_t dev{};
    std::uint64_t ino{};
    std::int64_t birth_ns{};

    bool operator==(const FileKey&) const = default;

    /// Found by boost::hash through argument-dependent lookup.
    friend std::size_t hash_value(const FileKey& key) noexcept {
        std::size_t seed = 0;
        boost::hash_combine(seed, key.dev);
        boost::hash_combine(seed, key.ino);
        boost::hash_combine(seed, key.birth_ns);
        return seed;
    }
};

/// One name in a directory, and the inode behind it.
struct Entry {
    /// Raw bytes, not necessarily UTF-8. For a root: its absolute path.
    std::string name;
    FileKey key;
    proto::FsMeta meta;

    bool operator==(const Entry&) const = default;
};

/// The result of looking up one name in a known directory.
struct Sighting {
    FileKey dir;
    Entry entry;
    /// The name no longer exists. `entry` then carries nothing but the name.
    bool gone{false};

    bool operator==(const Sighting&) const = default;
};

/// Everything found in one directory. Names the model knows but the listing lacks are gone.
struct Listing {
    FileKey dir;
    /// The directory's own metadata, if it was read again after the watch was in place.
    std::optional<proto::FsMeta> meta;
    /// Permission was denied, so `entries` is empty or incomplete.
    bool unreadable{false};
    std::vector<Entry> entries;

    bool operator==(const Listing&) const = default;
};

/// What /proc/PID/maps says about the code in a process.
struct LoadedCode {
    /// Files with code, without its program. Those that the city can't have are left out.
    std::vector<FileKey> libraries;
    /// Regions of memory that can be written and run.
    std::uint32_t writable{};

    bool operator==(const LoadedCode&) const = default;
};

/// One process, as a pass over /proc found it. PID and start time identify it.
struct ProcessSighting {
    std::uint32_t pid{};
    double started{};
    std::uint32_t parent_pid{};
    proto::Usage usage;
    /// Nothing if it was not read in this pass: what the model knows still stands.
    std::optional<proto::ProcessInfo> info;
    /// The file it runs, and the process that watches it or 0. Read together with `info`.
    std::optional<FileKey> program;
    std::uint32_t tracer_pid{};
    /// Without ID and time, which the model knows. Nothing if it wasn't read in this pass.
    // NOLINTNEXTLINE(readability-redundant-member-init): as in FsMeta
    std::optional<proto::ProcessActivity> activity{};
    /// Nothing if it wasn't read in this pass, which is most of the time.
    // NOLINTNEXTLINE(readability-redundant-member-init): as in FsMeta
    std::optional<LoadedCode> code{};

    bool operator==(const ProcessSighting&) const = default;
};

/// Every process there was at one moment. Those the model knows but the pass lacks have ended.
struct ProcessPass {
    std::uint64_t read_ns{};
    std::vector<ProcessSighting> processes;
    /// Only some were looked at, between two passes, because something happened to them. Then those
    /// in `gone` have ended, and nothing is said about the others. What processes use is compared
    /// from one pass to the next, so here it doesn't count.
    bool partial{false};
    std::vector<std::uint32_t> gone{}; // NOLINT(readability-redundant-member-init): as in FsMeta

    bool operator==(const ProcessPass&) const = default;
};

/// A process started a program.
struct ProgramStart {
    /// Nothing if nobody could find the file any more.
    std::optional<FileKey> program;
    /// Raw bytes. Can be empty.
    std::string path;
    std::uint32_t parent_pid{};

    bool operator==(const ProgramStart&) const = default;
};

/// A process ended.
struct ProcessExit {
    /// What it ran last.
    std::optional<FileKey> program;
    std::string path;
    std::uint32_t pid{};
    /// As wait() returns it.
    int status{};
    /// In seconds.
    double lasted{};

    bool operator==(const ProcessExit&) const = default;
};

/// A process read or wrote a file.
struct FileAccess {
    FileKey file;
    std::uint32_t pid{};
    bool written{};

    bool operator==(const FileAccess&) const = default;
};

/// What happened, as opposed to what is (ADR 0003).
struct Pulses {
    std::vector<ProgramStart> starts;
    std::vector<ProcessExit> exits;
    /// How many more there were.
    std::uint32_t lost{};
    /// Each with its pid, not yet with the ID of its process.
    // NOLINTBEGIN(readability-redundant-member-init): as in FsMeta
    std::vector<proto::Denial> denials{};
    /// The same goes for these.
    std::vector<proto::Signal> signals{};
    std::uint32_t lost_signals{};
    std::vector<FileAccess> accesses{};
    // NOLINTEND(readability-redundant-member-init)

    bool operator==(const Pulses&) const = default;
};

/// Observations that belong together. The model shows all of them or none, so a rename (one name
/// gone, another one found) is never visible half done.
struct Batch {
    std::vector<Entry> roots;
    std::vector<Sighting> sightings;
    std::vector<Listing> listings;
    std::optional<proto::Coverage> coverage;
    /// The complete mount table.
    std::optional<std::vector<proto::MountEntry>> mounts;
    /// Each one replaces the facts with the same name.
    std::vector<proto::Facts> facts;
    /// What happened before `processes` was read.
    Pulses pulses;
    std::optional<ProcessPass> processes;
    /// All sockets there are, without IDs. Those the model knows but this lacks are closed.
    std::optional<std::vector<proto::SocketInfo>> sockets;

    bool operator==(const Batch&) const = default;
};

} // namespace procpolis::model
