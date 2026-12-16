#pragma once

#include <procpolis/proto/messages.hpp>

#include <cstdint>
#include <functional>
#include <string_view>

namespace procpolis::record {

/// Writes the state as text that is the same for the same state: one line per thing, entities
/// sorted by ID, every number exact, every unusual byte escaped. Calls `sink` once per line.
///
/// web/src/store/recording.test.ts produces the same text from the store of the browser.
void write_canonical(proto::Snapshot snapshot, const std::function<void(std::string_view)>& sink);

/// A fingerprint of the canonical text (FNV-1a), to compare two states at a glance. Not
/// cryptographic: it finds mistakes, not manipulation.
[[nodiscard]] std::uint64_t state_hash(proto::Snapshot snapshot);

} // namespace procpolis::record
