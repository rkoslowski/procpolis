#pragma once

#include <procpolis/model/observation.hpp>
#include <procpolis/proto/messages.hpp>

#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <variant>

// What the sensor tells the server (schema/sensor.fbs, ADR 0018). It goes one way only.

namespace procpolis::ipc {

/// Where the sensor waits for the server if it runs as a system service.
inline constexpr const char* kSystemSocket = "/run/procpolis/sensor.sock";

/// The largest message the server accepts. The contents of a directory are always in one message:
/// this is room for about two million files in the same one.
inline constexpr std::size_t kMaxMessageBytes = std::size_t{256} << 20U;

/// Every message starts with its length without this prefix, in little-endian order.
inline constexpr std::size_t kPrefixBytes = sizeof(std::uint32_t);

/// The first message: which schema the sensor was built with.
struct Hello {
    std::uint64_t schema_hash{proto::kSensorSchemaHash};

    bool operator==(const Hello&) const = default;
};

[[nodiscard]] proto::Bytes encode(const Hello& hello);
[[nodiscard]] proto::Bytes encode(const model::Batch& batch);

/// Reads a message, length included. Returns nothing if it is malformed.
[[nodiscard]] std::optional<std::variant<Hello, model::Batch>>
decode(std::span<const std::uint8_t> bytes);

} // namespace procpolis::ipc
