#pragma once

#include <procpolis/proto/messages.hpp>

#include <cstdint>
#include <functional>
#include <string_view>
#include <vector>

namespace procpolis::record {

/// Everything there is at one moment, whether it comes from the world model or from a recording.
/// The names point into whatever it was taken from.
struct Snapshot {
    std::vector<proto::FsEntity> entities;
    proto::Coverage coverage;
    std::vector<proto::MountEntry> mounts;
    /// Sorted by name.
    std::vector<proto::Facts> facts;
};

/// Writes the state as text that is the same for the same state: one line per thing, entities
/// sorted by ID, every number exact, every unusual byte escaped. Calls `sink` once per line.
///
/// web/src/store/recording.test.ts produces the same text from the store of the browser.
void write_canonical(Snapshot snapshot, const std::function<void(std::string_view)>& sink);

/// A fingerprint of the canonical text (FNV-1a), to compare two states at a glance. Not
/// cryptographic: it finds mistakes, not manipulation.
[[nodiscard]] std::uint64_t state_hash(Snapshot snapshot);

} // namespace procpolis::record
