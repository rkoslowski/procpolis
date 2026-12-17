#pragma once

#include <procpolis/proto/messages.hpp>

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string_view>

// Pieces of messages that both protocols have: the one for browsers and recordings, and the one
// between sensor and server.

namespace procpolis::proto {

using ByteVector = flatbuffers::Vector<std::uint8_t>;

/// Texts of the system are raw bytes, not necessarily UTF-8.
[[nodiscard]] flatbuffers::Offset<ByteVector> create_bytes(flatbuffers::FlatBufferBuilder& fbb,
                                                           std::string_view text);
/// The same, but nothing at all for an empty text.
[[nodiscard]] flatbuffers::Offset<ByteVector>
create_optional_bytes(flatbuffers::FlatBufferBuilder& fbb, std::string_view text);
[[nodiscard]] flatbuffers::Offset<Mount> create_mount(flatbuffers::FlatBufferBuilder& fbb,
                                                      const MountEntry& mount);
[[nodiscard]] flatbuffers::Offset<FactGroup> create_group(flatbuffers::FlatBufferBuilder& fbb,
                                                          const Facts& group);

/// Empty if it is missing. Points into the message.
[[nodiscard]] std::string_view read_bytes(const ByteVector* bytes);
[[nodiscard]] MountEntry read_mount(const Mount& mount);
/// Returns nothing if a number isn't one: NaN differs even from itself, so no two states with it
/// would be the same.
[[nodiscard]] std::optional<Facts> read_group(const FactGroup& group);

} // namespace procpolis::proto
