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
/// Nothing if there are none.
[[nodiscard]] flatbuffers::Offset<Rights> create_rights(flatbuffers::FlatBufferBuilder& fbb,
                                                        const std::optional<ProcessRights>& rights);
[[nodiscard]] flatbuffers::Offset<Activity> create_activity(flatbuffers::FlatBufferBuilder& fbb,
                                                            const ProcessActivity& activity);
[[nodiscard]] flatbuffers::Offset<Socket> create_socket(flatbuffers::FlatBufferBuilder& fbb,
                                                        const SocketInfo& socket);
[[nodiscard]] flatbuffers::Offset<AccessDenial> create_denial(flatbuffers::FlatBufferBuilder& fbb,
                                                              const proto::Denial& denial);
using AclEntries = flatbuffers::Vector<const AclEntry*>;
/// Nothing if there are none.
[[nodiscard]] flatbuffers::Offset<AclEntries>
create_acl_entries(flatbuffers::FlatBufferBuilder& fbb, const std::vector<Acl::Entry>& entries);

/// Empty if it is missing. Points into the message.
[[nodiscard]] std::string_view read_bytes(const ByteVector* bytes);
[[nodiscard]] MountEntry read_mount(const Mount& mount);
/// Returns nothing if a number isn't one: NaN differs even from itself, so no two states with it
/// would be the same.
[[nodiscard]] std::optional<Facts> read_group(const FactGroup& group);
/// Returns nothing if a list doesn't have the length that it must have.
[[nodiscard]] std::optional<ProcessRights> read_rights(const Rights& rights);
/// Returns nothing if a number isn't one.
[[nodiscard]] std::optional<ProcessActivity> read_activity(const Activity& activity);
/// Returns nothing if an address has a length that no address has.
[[nodiscard]] std::optional<SocketInfo> read_socket(const Socket& socket);
[[nodiscard]] proto::Denial read_denial(const AccessDenial& denial);
[[nodiscard]] flatbuffers::Offset<SignalSent> create_signal(flatbuffers::FlatBufferBuilder& fbb,
                                                            const proto::Signal& signal);
/// Nothing if its cause is none that this schema knows.
[[nodiscard]] std::optional<proto::Signal> read_signal(const SignalSent& signal);
/// Returns nothing if an entry has a tag that no ACL has, or permissions beyond rwx.
[[nodiscard]] std::optional<std::vector<Acl::Entry>> read_acl_entries(const AclEntries* entries);

} // namespace procpolis::proto
