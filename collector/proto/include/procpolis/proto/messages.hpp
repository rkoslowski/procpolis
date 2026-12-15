#pragma once

#include <procpolis/proto/procpolis_generated.h>
#include <procpolis/proto/schema_hash.hpp>

#include <cstddef>
#include <cstdint>
#include <expected>
#include <span>
#include <string_view>
#include <vector>

namespace procpolis::proto {

/// Bumped only for breaking changes, which also need an ADR (schema/README.md).
inline constexpr std::uint16_t kProtocolVersion = 1;

/// The largest message a client may send (ADR 0006).
inline constexpr std::size_t kMaxClientMessageBytes = std::size_t{4} * 1024;

/// An encoded, size-prefixed message, ready for the wire or a recording.
using Bytes = std::vector<std::uint8_t>;

/// One filesystem entity, as the encoder takes it.
struct FsEntity {
    std::uint32_t id{};
    std::uint32_t parent{};
    EntityKind kind{EntityKind::Unknown};
    double size{};
    std::uint32_t mode{};
    /// Raw name bytes, no encoding assumed. string_view is used as a byte view here.
    std::string_view name;
};

[[nodiscard]] Bytes encode_auth(std::string_view token);
[[nodiscard]] Bytes encode_hello();
[[nodiscard]] Bytes encode_error(ErrorCode code, std::string_view message);

/// A complete keyframe in one frame (flags Keyframe | KeyframeEnd). Splitting large keyframes
/// into chunks of at most 1 MB arrives with the real world model in M1.
[[nodiscard]] Bytes encode_keyframe(std::uint64_t tick, std::span<const FsEntity> entities);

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

} // namespace procpolis::proto
