#include <procpolis/common/unique_fd.hpp>
#include <procpolis/sources/sockets.hpp>

#include "must.hpp"
#include "netlink_answer.hpp"

#include <arpa/inet.h>
#include <linux/inet_diag.h>
#include <linux/sock_diag.h>
#include <linux/tcp.h>
#include <linux/unix_diag.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/stat.h>

#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

using namespace procpolis;
using proto::SocketKind;
using test::Answer;
using test::attribute;
using test::Bytes;
using test::raw;

namespace {

inet_diag_msg inet(std::uint8_t family, std::uint8_t state, std::uint32_t inode) {
    inet_diag_msg message{};
    message.idiag_family = family;
    message.idiag_state = state;
    message.idiag_inode = inode;
    message.idiag_uid = 1000;
    message.idiag_rqueue = 1;
    message.idiag_wqueue = 128;
    message.id.idiag_sport = htons(631);
    message.id.idiag_dport = htons(0);
    message.id.idiag_src[0] = htonl(0x7f000001);
    return message;
}

unix_diag_msg unix_socket(std::uint8_t state, std::uint32_t inode) {
    unix_diag_msg message{};
    message.udiag_family = AF_UNIX;
    message.udiag_state = state;
    message.udiag_ino = inode;
    return message;
}

Bytes bytes(std::string_view text) {
    Bytes result;
    for (const char c : text) {
        result.push_back(static_cast<std::byte>(c));
    }
    return result;
}

} // namespace

TEST_CASE("TCP and UDP sockets: addresses, ports, queues and health") {
    tcp_info health{};
    health.tcpi_rtt = 250;
    health.tcpi_total_retrans = 3;
    health.tcpi_bytes_acked = 4096;
    health.tcpi_bytes_received = 512;
    Answer answer;
    answer.add(SOCK_DIAG_BY_FAMILY, inet(AF_INET, 10, 11),
               {attribute(INET_DIAG_INFO, raw(health))});
    answer.add(SOCK_DIAG_BY_FAMILY, inet(AF_INET6, 1, 12));
    answer.add(SOCK_DIAG_BY_FAMILY, inet(AF_INET, 6, 0));  // waits after closing: nobody's
    answer.add(SOCK_DIAG_BY_FAMILY, inet(AF_UNIX, 1, 13)); // not what was asked for
    std::vector<proto::SocketInfo> sockets;
    sources::parse_inet_sockets(answer.bytes(), SocketKind::Tcp, sockets);
    REQUIRE(sockets.size() == 2);
    const auto& listening = sockets[0];
    CHECK(listening.inode == 11);
    CHECK(listening.kind == SocketKind::Tcp);
    CHECK(listening.state == 10);
    CHECK(listening.local == std::string{"\x7f\0\0\x01", 4});
    CHECK(listening.local_port == 631);
    CHECK(listening.remote == std::string(4, '\0'));
    CHECK(listening.user == 1000);
    CHECK(listening.receive_queue == 1);
    CHECK(listening.send_queue == 128);
    CHECK(listening.rtt == 250);
    CHECK(listening.retransmits == 3);
    CHECK(listening.sent == 4096);
    CHECK(listening.received == 512);
    CHECK(sockets[1].local.size() == 16);
    CHECK(sockets[1].rtt == 0);
}

TEST_CASE("Health that an older kernel reports shorter is read as far as it goes") {
    tcp_info health{};
    health.tcpi_rtt = 99;
    auto shorter = raw(health);
    shorter.resize(8); // rtt comes later
    Answer answer;
    answer.add(SOCK_DIAG_BY_FAMILY, inet(AF_INET, 1, 1), {attribute(INET_DIAG_INFO, shorter)});
    std::vector<proto::SocketInfo> sockets;
    sources::parse_inet_sockets(answer.bytes(), SocketKind::Tcp, sockets);
    REQUIRE(sockets.size() == 1);
    CHECK(sockets[0].rtt == 0);
}

TEST_CASE("Unix sockets: names, peers and users") {
    Answer answer;
    answer.add(SOCK_DIAG_BY_FAMILY, unix_socket(10, 21),
               {attribute(UNIX_DIAG_NAME, bytes("/run/user/1000/wayland-0")),
                attribute(UNIX_DIAG_UID, raw(std::uint32_t{1000}))});
    answer.add(SOCK_DIAG_BY_FAMILY, unix_socket(1, 22),
               {attribute(UNIX_DIAG_NAME, bytes(std::string{"\0bus\xff", 5})),
                attribute(UNIX_DIAG_PEER, raw(std::uint32_t{23}))});
    answer.add(SOCK_DIAG_BY_FAMILY, unix_socket(7, 23), {attribute(UNIX_DIAG_NAME, Bytes{})});
    std::vector<proto::SocketInfo> sockets;
    sources::parse_unix_sockets(answer.bytes(), sockets);
    REQUIRE(sockets.size() == 3);
    CHECK(sockets[0].path == "/run/user/1000/wayland-0");
    CHECK(sockets[0].state == 10);
    CHECK(sockets[0].user == 1000);
    CHECK(sockets[1].path == "@bus\xff"); // only the kernel knows it
    CHECK(sockets[1].peer == 23);
    CHECK(sockets[2].path.empty());
    CHECK(sockets[2].local.empty());
}

TEST_CASE("Broken socket answers are cut where they stop making sense") {
    Answer answer;
    answer.add(SOCK_DIAG_BY_FAMILY, unix_socket(1, 1),
               {attribute(UNIX_DIAG_NAME, bytes(std::string(200, 'x'))),
                attribute(UNIX_DIAG_PEER, Bytes{std::byte{1}})}); // too short for a number
    answer.add(SOCK_DIAG_BY_FAMILY, inet(AF_INET, 1, 2));
    const auto whole = answer.bytes();
    for (std::size_t size = 0; size <= whole.size(); ++size) {
        std::vector<proto::SocketInfo> sockets;
        sources::parse_unix_sockets(whole.first(size), sockets);
        sources::parse_inet_sockets(whole.first(size), SocketKind::Udp, sockets);
        for (const auto& socket : sockets) {
            CHECK(socket.path.size() <= 108); // no longer than the kernel allows
            CHECK(socket.peer == 0);
        }
    }
}

TEST_CASE("The kernel lists the sockets of this test, with their states and peers") {
    const auto inode_of = [](int fd) {
        struct stat about{};
        REQUIRE(::fstat(fd, &about) == 0);
        return static_cast<std::uint64_t>(about.st_ino);
    };
    const common::UniqueFd listener{::socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0)};
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    REQUIRE(::bind(listener.get(), reinterpret_cast<const sockaddr*>(&address), // NOLINT
                   sizeof address) == 0);
    REQUIRE(::listen(listener.get(), 4) == 0);
    const common::UniqueFd datagrams{::socket(AF_INET6, SOCK_DGRAM | SOCK_CLOEXEC, 0)};
    std::array<int, 2> pair{};
    REQUIRE(::socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, pair.data()) == 0);
    const common::UniqueFd one{pair[0]};
    const common::UniqueFd other{pair[1]};

    const auto sockets = sources::read_sockets(sources::SystemRoot{});
    const auto find = [&](std::uint64_t inode) -> std::optional<proto::SocketInfo> {
        const auto found = std::ranges::find(sockets, inode, &proto::SocketInfo::inode);
        return found == sockets.end() ? std::nullopt : std::optional{*found};
    };
    const auto ends = find(inode_of(one.get()));
    if (!ends) {
        SKIP("the kernel can't list sockets here"); // sock_diag is a module that may be missing
    }
    CHECK(ends->kind == SocketKind::Unix);
    CHECK(ends->peer == inode_of(other.get()));
    CHECK(test::must(find(inode_of(other.get()))).peer == inode_of(one.get()));
    if (const auto tcp = find(inode_of(listener.get()))) {
        CHECK(tcp->kind == SocketKind::Tcp);
        CHECK(tcp->state == 10); // listening
        CHECK(tcp->local == std::string{"\x7f\0\0\x01", 4});
        CHECK(tcp->send_queue == 4); // the backlog
    }
    if (const auto udp = find(inode_of(datagrams.get()))) {
        CHECK(udp->kind == SocketKind::Udp);
        CHECK(udp->local.size() == 16);
    }
}

TEST_CASE("Netlink sockets say what they talk to the kernel about") {
    std::vector<proto::SocketInfo> sockets;
    sources::parse_netlink_sockets(
        "sk               Eth Pid        Groups   Rmem     Wmem     Dump  Locks    Drops    Inode\n"
        "0000000007107f41 0   6214       00000440 0        0        0     2        0        43901  "
        " \n"
        "0000000007107f42 9   0          00000000 0        0        0     2        0        5\n"
        "0000000007107f43 9   4294967295 00000000 0        0        0     2        0        6\n"
        "0000000007107f44 77  12         00000000 0        0        0     2        0        7\n"
        "cut 0 1\n",
        sockets);
    REQUIRE(sockets.size() == 3); // not the header, and not the kernel's own end
    CHECK(sockets[0].inode == 43901);
    CHECK(sockets[0].kind == SocketKind::Netlink);
    CHECK(sockets[0].path == "route");
    CHECK(sockets[1].path == "audit");
    CHECK(sockets[2].path == "protocol 77");
}
