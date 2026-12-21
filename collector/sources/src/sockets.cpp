#include <procpolis/sources/sockets.hpp>

#include <procpolis/sources/netlink.hpp>

#include "repeat.hpp"
#include "text.hpp"

#include <procpolis/common/parse.hpp>

#include <arpa/inet.h>
#include <linux/inet_diag.h>
#include <linux/netlink.h>
#include <linux/sock_diag.h>
#include <linux/tcp.h>
#include <linux/unix_diag.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/un.h>

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <format>
#include <string>
#include <string_view>
#include <utility>

namespace procpolis::sources {

namespace {

using Bytes = std::span<const std::byte>;

// The kernel's numbers for the states of TCP (include/net/tcp_states.h, not in the uapi headers).
constexpr unsigned kSynReceived = 3;
constexpr unsigned kTimeWait = 6;
constexpr unsigned kNewSynReceived = 12;
/// Those in these states have no inode: no process holds them.
constexpr std::uint32_t kWithoutOwner =
    (1U << kSynReceived) | (1U << kTimeWait) | (1U << kNewSynReceived);

std::string text_of(Bytes data) {
    return {reinterpret_cast<const char*>(data.data()), data.size()}; // NOLINT(*-reinterpret-cast)
}

std::optional<Bytes> find(const std::vector<NetlinkAttribute>& attributes, std::uint16_t type) {
    const auto found = std::ranges::find(attributes, type, &NetlinkAttribute::type);
    return found == attributes.end() ? std::nullopt : std::optional{found->data};
}

/// The first `size` bytes of an address that the kernel keeps in four words, in network order.
std::string address_of(std::span<const std::uint32_t, 4> words, std::size_t size) {
    return text_of(std::as_bytes(words).first(size));
}

} // namespace

void parse_inet_sockets(std::span<const std::byte> answer, proto::SocketKind kind,
                        std::vector<proto::SocketInfo>& sockets) {
    for (const auto& message : split_messages(answer)) {
        const auto info = read_struct<inet_diag_msg>(message.payload);
        if (message.type != SOCK_DIAG_BY_FAMILY || !info || info->idiag_inode == 0 ||
            (info->idiag_family != AF_INET && info->idiag_family != AF_INET6)) {
            continue;
        }
        const std::size_t size = info->idiag_family == AF_INET ? 4 : 16;
        proto::SocketInfo socket{.inode = info->idiag_inode,
                                 .kind = kind,
                                 .state = info->idiag_state,
                                 .local = address_of(info->id.idiag_src, size),
                                 .local_port = ntohs(info->id.idiag_sport),
                                 .remote = address_of(info->id.idiag_dst, size),
                                 .remote_port = ntohs(info->id.idiag_dport),
                                 .user = info->idiag_uid,
                                 .receive_queue = info->idiag_rqueue,
                                 .send_queue = info->idiag_wqueue};
        const auto attributes = attributes_after<inet_diag_msg>(message.payload);
        if (const auto health = find(attributes, INET_DIAG_INFO)) {
            // Each kernel has a longer or shorter one; what it doesn't have stays 0.
            tcp_info tcp{};
            std::memcpy(&tcp, health->data(), std::min(health->size(), sizeof tcp));
            socket.rtt = tcp.tcpi_rtt;
            socket.retransmits = tcp.tcpi_total_retrans;
            socket.sent = tcp.tcpi_bytes_acked;
            socket.received = tcp.tcpi_bytes_received;
        }
        sockets.push_back(std::move(socket));
    }
}

void parse_unix_sockets(std::span<const std::byte> answer,
                        std::vector<proto::SocketInfo>& sockets) {
    constexpr std::size_t kLongestPath = sizeof(sockaddr_un::sun_path);
    for (const auto& message : split_messages(answer)) {
        const auto info = read_struct<unix_diag_msg>(message.payload);
        if (message.type != SOCK_DIAG_BY_FAMILY || !info || info->udiag_family != AF_UNIX) {
            continue;
        }
        proto::SocketInfo socket{
            .inode = info->udiag_ino, .kind = proto::SocketKind::Unix, .state = info->udiag_state};
        const auto attributes = attributes_after<unix_diag_msg>(message.payload);
        if (const auto name = find(attributes, UNIX_DIAG_NAME); name && !name->empty()) {
            socket.path = text_of(name->first(std::min(name->size(), kLongestPath)));
            if (socket.path.front() == '\0') {
                socket.path.front() = '@'; // a name only in the kernel, not in the filesystem
            }
        }
        if (const auto peer =
                find(attributes, UNIX_DIAG_PEER).and_then(read_struct<std::uint32_t>)) {
            socket.peer = *peer;
        }
        if (const auto user =
                find(attributes, UNIX_DIAG_UID).and_then(read_struct<std::uint32_t>)) {
            socket.user = *user;
        }
        sockets.push_back(std::move(socket));
    }
}

void parse_netlink_sockets(std::string_view text, std::vector<proto::SocketInfo>& sockets) {
    // include/uapi/linux/netlink.h
    static constexpr auto kProtocols = std::to_array<std::string_view>(
        {"route",   "",      "user", "",          "sock_diag", "netfilter log", "ipsec",  "selinux",
         "iscsi",   "audit", "fib",  "connector", "netfilter", "ip6 firewall",  "decnet", "uevent",
         "generic", "",      "scsi", "ecryptfs",  "rdma",      "crypto",        "smc"});
    each_line(text, [&](std::string_view line) {
        // "sk Eth Pid Groups Rmem Wmem Dump Locks Drops Inode"; "Eth" is the protocol, "Pid" a
        // port.
        take_word(line);
        const auto protocol = common::parse_decimal<std::uint32_t>(take_word(line));
        const auto port = common::parse_decimal<std::uint32_t>(take_word(line));
        for (int i = 0; i < 6; ++i) {
            take_word(line);
        }
        const auto inode = common::parse_decimal<std::uint64_t>(take_word(line));
        if (!protocol || !port || !inode || *port == 0 || *inode == 0) {
            return; // the header, and the kernel's own ends, which have port 0
        }
        const auto name = *protocol < kProtocols.size() ? kProtocols.at(*protocol) : "";
        sockets.push_back(
            {.inode = *inode,
             .kind = proto::SocketKind::Netlink,
             .path = name.empty() ? std::format("protocol {}", *protocol) : std::string{name}});
    });
}

std::vector<proto::SocketInfo> read_sockets(const SystemRoot& root) {
    std::vector<proto::SocketInfo> sockets;
    parse_netlink_sockets(root.read("proc/net/netlink").value_or(""), sockets);
    auto diag = Netlink::open(NETLINK_SOCK_DIAG);
    if (!diag) {
        return sockets;
    }
    for (const auto& [kind, protocol] : {std::pair{proto::SocketKind::Tcp, IPPROTO_TCP},
                                         std::pair{proto::SocketKind::Udp, IPPROTO_UDP}}) {
        for (const int family : {AF_INET, AF_INET6}) {
            inet_diag_req_v2 request{};
            request.sdiag_family = static_cast<std::uint8_t>(family);
            request.sdiag_protocol = static_cast<std::uint8_t>(protocol);
            request.idiag_states = ~kWithoutOwner;
            if (kind == proto::SocketKind::Tcp) {
                request.idiag_ext = 1U << (INET_DIAG_INFO - 1);
            }
            if (const auto answer = diag->dump(SOCK_DIAG_BY_FAMILY, bytes_of(request))) {
                parse_inet_sockets(*answer, kind, sockets);
            }
        }
    }
    unix_diag_req request{};
    request.sdiag_family = AF_UNIX;
    request.udiag_states = ~0U;
    request.udiag_show = UDIAG_SHOW_NAME | UDIAG_SHOW_PEER | UDIAG_SHOW_UID;
    if (const auto answer = diag->dump(SOCK_DIAG_BY_FAMILY, bytes_of(request))) {
        parse_unix_sockets(*answer, sockets);
    }
    return sockets;
}

void follow_sockets(const SystemRoot& root, std::chrono::milliseconds interval,
                    const std::function<void(model::Batch)>& sink, const std::stop_token& stop) {
    repeat(interval, stop, [&] {
        model::Batch batch;
        batch.sockets = read_sockets(root);
        sink(std::move(batch));
    });
}

} // namespace procpolis::sources
