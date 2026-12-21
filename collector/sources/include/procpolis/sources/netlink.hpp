#pragma once

#include <procpolis/common/result.hpp>
#include <procpolis/common/unique_fd.hpp>

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <optional>
#include <span>
#include <type_traits>
#include <vector>

// Netlink: how programs ask the kernel about the network (ADR 0024). A request is a header and a
// struct; the answer is a series of messages, each a header, a struct and attributes. An attribute
// is a type, a length and a value, so new ones can be added without breaking old programs.

namespace procpolis::sources {

struct NetlinkMessage {
    std::uint16_t type{};
    std::span<const std::byte> payload;
};

struct NetlinkAttribute {
    /// Without the flags in the two highest bits.
    std::uint16_t type{};
    std::span<const std::byte> data;
};

/// The messages in what the kernel sent. Stops at the first one whose length doesn't fit.
[[nodiscard]] std::vector<NetlinkMessage> split_messages(std::span<const std::byte> bytes);

/// The attributes after the struct of a message, or inside a nested attribute.
[[nodiscard]] std::vector<NetlinkAttribute> split_attributes(std::span<const std::byte> bytes);

/// A struct at the start of `bytes`, or nothing if they are too short. Copied, because netlink only
/// promises an alignment of four.
template <typename T>
[[nodiscard]] std::optional<T> read_struct(std::span<const std::byte> bytes) {
    static_assert(std::is_trivially_copyable_v<T>);
    if (bytes.size() < sizeof(T)) {
        return std::nullopt;
    }
    T value{};
    std::memcpy(&value, bytes.data(), sizeof(T));
    return value;
}

/// The attributes after the struct T at the start of a message. Empty if the message is too short.
template <typename T>
[[nodiscard]] std::vector<NetlinkAttribute> attributes_after(std::span<const std::byte> payload) {
    constexpr std::size_t kAlign = 4;
    const std::size_t start = (sizeof(T) + kAlign - 1) / kAlign * kAlign;
    return payload.size() < start ? std::vector<NetlinkAttribute>{}
                                  : split_attributes(payload.subspan(start));
}

/// A netlink socket of one protocol, such as NETLINK_ROUTE.
class Netlink {
public:
    [[nodiscard]] static common::Result<Netlink> open(int protocol);

    /// Asks for everything of one kind: `type` is the request (RTM_GETLINK), `header` the struct
    /// that follows it. Returns the answers, one message after the other, as the kernel sent them.
    [[nodiscard]] common::Result<std::vector<std::byte>> dump(std::uint16_t type,
                                                              std::span<const std::byte> header);

    /// Asks one question that isn't about everything, and returns the answer.
    [[nodiscard]] common::Result<std::vector<std::byte>> ask(std::uint16_t type,
                                                             std::span<const std::byte> header);

private:
    [[nodiscard]] common::Result<std::vector<std::byte>>
    request(std::uint16_t type, std::uint16_t flags, std::span<const std::byte> header);

    explicit Netlink(common::UniqueFd socket) : socket_{std::move(socket)} {}

    common::UniqueFd socket_;
    std::uint32_t sequence_{0};
};

/// The bytes of a struct, to send as a header.
template <typename T>
[[nodiscard]] std::span<const std::byte> bytes_of(const T& value) {
    static_assert(std::is_trivially_copyable_v<T>);
    return std::as_bytes(std::span{&value, 1});
}

} // namespace procpolis::sources
