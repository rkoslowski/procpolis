#include <procpolis/sources/netlink.hpp>

#include <linux/netlink.h>
#include <sys/socket.h>
#include <sys/types.h>

#include <algorithm>
#include <cerrno>
#include <system_error>
#include <utility>

namespace procpolis::sources {

namespace {

constexpr std::size_t kAlign = 4;
constexpr std::uint16_t kTypeMask =
    0x3fff; // NLA_TYPE_MASK: without NLA_F_NESTED and NLA_F_NET_BYTEORDER
/// More than any answer about a computer's network. A larger one is an error, not a reason to run
/// out of memory.
constexpr std::size_t kMaxAnswer = std::size_t{64} << 20;
/// What the kernel sends at once is at most a page or two; 32 KiB is what it recommends to read.
constexpr std::size_t kReadSize = std::size_t{64} << 10;

constexpr std::size_t aligned(std::size_t size) {
    return (size + kAlign - 1) / kAlign * kAlign;
}

} // namespace

std::vector<NetlinkMessage> split_messages(std::span<const std::byte> bytes) {
    std::vector<NetlinkMessage> messages;
    while (const auto header = read_struct<nlmsghdr>(bytes)) {
        if (header->nlmsg_len < sizeof(nlmsghdr) || header->nlmsg_len > bytes.size()) {
            break;
        }
        messages.push_back(
            {.type = header->nlmsg_type,
             .payload = bytes.subspan(sizeof(nlmsghdr), header->nlmsg_len - sizeof(nlmsghdr))});
        bytes = bytes.subspan(std::min(aligned(header->nlmsg_len), bytes.size()));
    }
    return messages;
}

std::vector<NetlinkAttribute> split_attributes(std::span<const std::byte> bytes) {
    std::vector<NetlinkAttribute> attributes;
    while (const auto header = read_struct<nlattr>(bytes)) {
        if (header->nla_len < sizeof(nlattr) || header->nla_len > bytes.size()) {
            break;
        }
        attributes.push_back(
            {.type = static_cast<std::uint16_t>(header->nla_type & kTypeMask),
             .data = bytes.subspan(sizeof(nlattr), header->nla_len - sizeof(nlattr))});
        bytes = bytes.subspan(std::min(aligned(header->nla_len), bytes.size()));
    }
    return attributes;
}

common::Result<Netlink> Netlink::open(int protocol) {
    common::UniqueFd socket{::socket(AF_NETLINK, SOCK_RAW | SOCK_CLOEXEC, protocol)};
    if (!socket) {
        return common::fail_errno();
    }
    return Netlink{std::move(socket)};
}

common::Result<std::vector<std::byte>> Netlink::dump(std::uint16_t type,
                                                     std::span<const std::byte> header) {
    return request(type, NLM_F_DUMP, header);
}

common::Result<std::vector<std::byte>> Netlink::ask(std::uint16_t type,
                                                    std::span<const std::byte> header) {
    return request(type, NLM_F_ACK, header); // the ACK says that nothing more will come
}

common::Result<std::vector<std::byte>> Netlink::request(std::uint16_t type, std::uint16_t flags,
                                                        std::span<const std::byte> request_header) {
    const std::uint32_t sequence = ++sequence_;
    std::vector<std::byte> request(sizeof(nlmsghdr) + aligned(request_header.size()));
    const nlmsghdr head{.nlmsg_len = static_cast<std::uint32_t>(request.size()),
                        .nlmsg_type = type,
                        .nlmsg_flags = static_cast<std::uint16_t>(NLM_F_REQUEST | flags),
                        .nlmsg_seq = sequence,
                        .nlmsg_pid = 0};
    std::ranges::copy(bytes_of(head), request.begin());
    std::ranges::copy(request_header, request.begin() + sizeof(nlmsghdr));
    sockaddr_nl kernel{};
    kernel.nl_family = AF_NETLINK;
    // NOLINTNEXTLINE(*-reinterpret-cast): that is how the socket API takes addresses
    const auto* address = reinterpret_cast<const sockaddr*>(&kernel);
    if (::sendto(socket_.get(), request.data(), request.size(), 0, address, sizeof kernel) < 0) {
        return common::fail_errno();
    }

    std::vector<std::byte> answer;
    std::vector<std::byte> buffer(kReadSize);
    for (;;) {
        const ssize_t size = ::recv(socket_.get(), buffer.data(), buffer.size(), 0);
        if (size < 0) {
            if (errno == EINTR) {
                continue;
            }
            return common::fail_errno();
        }
        const auto received = std::span{buffer}.first(static_cast<std::size_t>(size));
        for (std::span<const std::byte> rest = received;
             const auto header = read_struct<nlmsghdr>(rest);) {
            if (header->nlmsg_len < sizeof(nlmsghdr) || header->nlmsg_len > rest.size()) {
                return std::unexpected{std::make_error_code(std::errc::bad_message)};
            }
            const auto message = rest.first(header->nlmsg_len);
            rest = rest.subspan(std::min(aligned(header->nlmsg_len), rest.size()));
            if (header->nlmsg_seq != sequence) {
                continue; // an answer to an earlier question that was given up
            }
            if (header->nlmsg_type == NLMSG_DONE) {
                return answer;
            }
            if (header->nlmsg_type == NLMSG_ERROR) {
                const auto error = read_struct<nlmsgerr>(message.subspan(sizeof(nlmsghdr)));
                if (error && error->error == 0 && flags == NLM_F_ACK) {
                    return answer;
                }
                return std::unexpected{
                    std::error_code{error ? -error->error : EBADMSG, std::system_category()}};
            }
            if (answer.size() + message.size() > kMaxAnswer) {
                return std::unexpected{std::make_error_code(std::errc::message_size)};
            }
            answer.insert(answer.end(), message.begin(), message.end());
            // Each message keeps its alignment.
            answer.resize(aligned(answer.size()));
        }
    }
}

} // namespace procpolis::sources
