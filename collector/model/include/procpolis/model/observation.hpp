#pragma once

#include <procpolis/proto/messages.hpp>

#include <boost/container_hash/hash.hpp>

#include <cstddef>
#include <cstdint>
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
};

/// Everything found in one directory.
struct Listing {
    FileKey dir;
    /// Permission was denied, so `entries` is empty or incomplete.
    bool unreadable{false};
    std::vector<Entry> entries;
};

} // namespace procpolis::model
