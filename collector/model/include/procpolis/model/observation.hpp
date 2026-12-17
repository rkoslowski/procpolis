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

    bool operator==(const ProcessSighting&) const = default;
};

/// Every process there was at one moment. Those the model knows but the pass lacks have ended.
struct ProcessPass {
    std::uint64_t read_ns{};
    std::vector<ProcessSighting> processes;

    bool operator==(const ProcessPass&) const = default;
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
    std::optional<ProcessPass> processes;

    bool operator==(const Batch&) const = default;
};

} // namespace procpolis::model
