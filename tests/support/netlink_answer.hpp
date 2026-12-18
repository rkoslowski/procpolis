#pragma once

#include <procpolis/sources/netlink.hpp>

#include <linux/netlink.h>

#include <cstddef>
#include <cstdint>
#include <initializer_list>
#include <span>
#include <string_view>
#include <vector>

// Builds answers as the kernel would send them over netlink, for the parsers' tests.

namespace procpolis::test {

using Bytes = std::vector<std::byte>;

inline void pad(Bytes& bytes) {
    bytes.resize((bytes.size() + 3) / 4 * 4);
}

template <typename T>
Bytes raw(const T& value) {
    const auto view = sources::bytes_of(value);
    return {view.begin(), view.end()};
}

inline Bytes attribute(std::uint16_t type, const Bytes& data) {
    Bytes bytes = raw(nlattr{.nla_len = static_cast<std::uint16_t>(sizeof(nlattr) + data.size()),
                             .nla_type = type});
    bytes.insert(bytes.end(), data.begin(), data.end());
    pad(bytes);
    return bytes;
}

inline Bytes text(std::string_view value) {
    Bytes bytes;
    for (const char c : value) {
        bytes.push_back(static_cast<std::byte>(c));
    }
    bytes.push_back(std::byte{0});
    return bytes;
}

/// What the kernel would answer: messages one after the other.
class Answer {
public:
    template <typename T>
    Answer& add(std::uint16_t type, const T& header, std::initializer_list<Bytes> attributes = {}) {
        Bytes body = raw(header);
        pad(body);
        for (const Bytes& one : attributes) {
            body.insert(body.end(), one.begin(), one.end());
        }
        Bytes message =
            raw(nlmsghdr{.nlmsg_len = static_cast<std::uint32_t>(sizeof(nlmsghdr) + body.size()),
                         .nlmsg_type = type,
                         .nlmsg_flags = 0,
                         .nlmsg_seq = 1,
                         .nlmsg_pid = 0});
        message.insert(message.end(), body.begin(), body.end());
        bytes_.insert(bytes_.end(), message.begin(), message.end());
        return *this;
    }
    [[nodiscard]] std::span<const std::byte> bytes() const { return bytes_; }

private:
    Bytes bytes_;
};

} // namespace procpolis::test
