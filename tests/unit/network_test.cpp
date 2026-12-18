#include <procpolis/sources/netlink.hpp>
#include <procpolis/sources/network.hpp>

#include <arpa/inet.h>
#include <linux/fib_rules.h>
#include <linux/if.h>
#include <linux/if_addr.h>
#include <linux/if_link.h>
#include <linux/neighbour.h>
#include <linux/netlink.h>
#include <linux/rtnetlink.h>
#include <sys/socket.h>

#include <catch2/catch_test_macros.hpp>

#include <array>
#include <cstddef>
#include <cstdint>
#include <initializer_list>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

using namespace procpolis;
using sources::FactList;

namespace {

using Bytes = std::vector<std::byte>;

void pad(Bytes& bytes) {
    bytes.resize((bytes.size() + 3) / 4 * 4);
}

template <typename T>
Bytes raw(const T& value) {
    const auto view = sources::bytes_of(value);
    return {view.begin(), view.end()};
}

Bytes attribute(std::uint16_t type, const Bytes& data) {
    Bytes bytes = raw(nlattr{.nla_len = static_cast<std::uint16_t>(sizeof(nlattr) + data.size()),
                             .nla_type = type});
    bytes.insert(bytes.end(), data.begin(), data.end());
    pad(bytes);
    return bytes;
}

Bytes text(std::string_view value) {
    Bytes bytes;
    for (const char c : value) {
        bytes.push_back(static_cast<std::byte>(c));
    }
    bytes.push_back(std::byte{0});
    return bytes;
}

Bytes ipv4(const char* address) {
    in_addr parsed{};
    REQUIRE(::inet_pton(AF_INET, address, &parsed) == 1);
    return raw(parsed);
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

/// The facts, as item → key → text or number.
std::map<std::string, std::map<std::string, std::string>> table(FactList facts) {
    std::map<std::string, std::map<std::string, std::string>> result;
    for (const auto& fact : std::move(facts).take()) {
        result[fact.item][fact.key] =
            fact.text.empty() ? std::to_string(static_cast<long long>(fact.number)) : fact.text;
    }
    return result;
}

Answer two_links() {
    Answer answer;
    answer.add(
        RTM_NEWLINK,
        ifinfomsg{.ifi_family = 0,
                  .__ifi_pad = 0,
                  .ifi_type = 772,
                  .ifi_index = 1,
                  .ifi_flags = IFF_LOOPBACK | IFF_UP,
                  .ifi_change = 0},
        {attribute(IFLA_IFNAME, text("lo")), attribute(IFLA_OPERSTATE, Bytes{std::byte{0}})});
    std::array<std::uint64_t, 8> stats{10, 20, 1000, 2000, 1, 2, 3, 4};
    answer.add(RTM_NEWLINK,
               ifinfomsg{.ifi_family = 0,
                         .__ifi_pad = 0,
                         .ifi_type = 1,
                         .ifi_index = 3,
                         .ifi_flags = IFF_UP,
                         .ifi_change = 0},
               {attribute(IFLA_IFNAME, text("wg0")), attribute(IFLA_OPERSTATE, Bytes{std::byte{6}}),
                attribute(IFLA_MTU, raw(std::uint32_t{1420})),
                attribute(IFLA_ADDRESS, Bytes{std::byte{0x52}, std::byte{0x54}, std::byte{0},
                                              std::byte{0x12}, std::byte{0x34}, std::byte{0x56}}),
                attribute(IFLA_MASTER, raw(std::uint32_t{1})),
                attribute(IFLA_LINKINFO, attribute(IFLA_INFO_KIND, text("wireguard"))),
                attribute(IFLA_STATS64, raw(stats))});
    return answer;
}

} // namespace

TEST_CASE("Interfaces: kind, state, size of packets and traffic") {
    const auto answer = two_links();
    FactList facts;
    sources::parse_links(
        answer.bytes(), [](std::string_view) { return std::string{"wired"}; }, facts);
    const auto found = table(std::move(facts));
    CHECK(found.at("lo").at("kind") == "loopback");
    CHECK(found.at("lo").at("state") == "unknown");
    CHECK_FALSE(found.at("lo").contains("hardware address"));
    const auto& wg = found.at("wg0");
    CHECK(wg.at("kind") == "wireguard"); // what the driver says comes first
    CHECK(wg.at("state") == "up");
    CHECK(wg.at("largest packet") == "1420");
    CHECK(wg.at("hardware address") == "52:54:00:12:34:56");
    CHECK(wg.at("part of") == "lo");
    CHECK(wg.at("received") == "1000");
    CHECK(wg.at("sent") == "2000");
    CHECK(wg.at("errors") == "3");
    CHECK(wg.at("dropped") == "7");
    CHECK(sources::interface_names(answer.bytes()) ==
          sources::InterfaceNames{{1, "lo"}, {3, "wg0"}});
}

TEST_CASE("Addresses, routes, rules and neighbors") {
    const sources::InterfaceNames names{{2, "eth0"}};
    SECTION("addresses") {
        Answer answer;
        answer.add(
            RTM_NEWADDR,
            ifaddrmsg{.ifa_family = AF_INET,
                      .ifa_prefixlen = 24,
                      .ifa_flags = IFA_F_PERMANENT,
                      .ifa_scope = RT_SCOPE_UNIVERSE,
                      .ifa_index = 2},
            {attribute(IFA_ADDRESS, ipv4("192.0.2.1")), attribute(IFA_LOCAL, ipv4("192.0.2.7"))});
        answer.add(RTM_NEWADDR,
                   ifaddrmsg{.ifa_family = AF_INET6,
                             .ifa_prefixlen = 64,
                             .ifa_flags = 0,
                             .ifa_scope = RT_SCOPE_LINK,
                             .ifa_index = 9},
                   {attribute(IFA_ADDRESS, Bytes(16, std::byte{0}))});
        FactList facts;
        sources::parse_addresses(answer.bytes(), names, facts);
        const auto found = table(std::move(facts));
        CHECK(found.at("192.0.2.7/24").at("interface") == "eth0"); // the own end, not the other
        CHECK(found.at("192.0.2.7/24").at("assigned") == "fixed");
        CHECK(found.at("::/64").at("interface") == "number 9");
        CHECK(found.at("::/64").at("scope") == "link");
    }
    SECTION("routes") {
        Answer answer;
        const auto route = [](std::uint8_t table, std::uint8_t length) {
            return rtmsg{.rtm_family = AF_INET,
                         .rtm_dst_len = length,
                         .rtm_src_len = 0,
                         .rtm_tos = 0,
                         .rtm_table = table,
                         .rtm_protocol = RTPROT_DHCP,
                         .rtm_scope = RT_SCOPE_UNIVERSE,
                         .rtm_type = RTN_UNICAST,
                         .rtm_flags = 0};
        };
        answer.add(RTM_NEWROUTE, route(RT_TABLE_MAIN, 0),
                   {attribute(RTA_GATEWAY, ipv4("192.0.2.1")),
                    attribute(RTA_OIF, raw(std::uint32_t{2})),
                    attribute(RTA_PRIORITY, raw(std::uint32_t{600}))});
        answer.add(RTM_NEWROUTE, route(RT_TABLE_LOCAL, 32),
                   {attribute(RTA_DST, ipv4("192.0.2.7"))});
        FactList facts;
        sources::parse_routes(answer.bytes(), names, facts);
        const auto found = table(std::move(facts));
        REQUIRE(found.size() == 1); // not the table "local"
        const auto& route_facts = found.at("main: default on eth0, metric 600");
        CHECK(route_facts.at("gateway") == "192.0.2.1");
        CHECK(route_facts.at("learned") == "DHCP");
    }
    SECTION("rules") {
        Answer answer;
        answer.add(RTM_NEWRULE,
                   fib_rule_hdr{.family = AF_INET,
                                .dst_len = 0,
                                .src_len = 8,
                                .tos = 0,
                                .table = RT_TABLE_MAIN,
                                .res1 = 0,
                                .res2 = 0,
                                .action = FR_ACT_TO_TBL,
                                .flags = FIB_RULE_INVERT},
                   {attribute(FRA_PRIORITY, raw(std::uint32_t{32766})),
                    attribute(FRA_SRC, ipv4("10.0.0.0"))});
        FactList facts;
        sources::parse_rules(answer.bytes(), facts);
        const auto found = table(std::move(facts));
        const auto& rule = found.at("IPv4, priority 32766");
        CHECK(rule.at("action") == "look up main");
        CHECK(rule.at("from") == "10.0.0.0/8");
        CHECK(rule.contains("inverted"));
    }
    SECTION("neighbors") {
        Answer answer;
        const auto neighbor = [](std::uint16_t state, std::uint8_t flags) {
            return ndmsg{.ndm_family = AF_INET,
                         .ndm_pad1 = 0,
                         .ndm_pad2 = 0,
                         .ndm_ifindex = 2,
                         .ndm_state = state,
                         .ndm_flags = flags,
                         .ndm_type = 0};
        };
        answer.add(RTM_NEWNEIGH, neighbor(NUD_REACHABLE, NTF_ROUTER),
                   {attribute(NDA_DST, ipv4("192.0.2.1")),
                    attribute(NDA_LLADDR, Bytes(6, std::byte{0xab}))});
        answer.add(RTM_NEWNEIGH, neighbor(NUD_NOARP, 0), {attribute(NDA_DST, ipv4("224.0.0.1"))});
        FactList facts;
        sources::parse_neighbors(answer.bytes(), names, facts);
        const auto found = table(std::move(facts));
        REQUIRE(found.size() == 1); // made-up entries are left out
        CHECK(found.at("192.0.2.1").at("state") == "reachable");
        CHECK(found.at("192.0.2.1").at("router") == "yes");
        CHECK(found.at("192.0.2.1").at("hardware address") == "ab:ab:ab:ab:ab:ab");
    }
}

TEST_CASE("Broken answers are cut where they stop making sense") {
    const auto answer = two_links();
    const auto whole = answer.bytes();
    for (std::size_t size = 0; size < whole.size(); ++size) {
        FactList facts;
        sources::parse_links(
            whole.first(size), [](std::string_view) { return std::string{}; }, facts);
        (void)std::move(facts).take();
    }
    // A length that points past the end, and one that is too small to be a header.
    Bytes lying = raw(nlmsghdr{.nlmsg_len = 4096,
                               .nlmsg_type = RTM_NEWLINK,
                               .nlmsg_flags = 0,
                               .nlmsg_seq = 0,
                               .nlmsg_pid = 0});
    CHECK(sources::split_messages(lying).empty());
    Bytes tiny = raw(nlmsghdr{.nlmsg_len = 3,
                              .nlmsg_type = RTM_NEWLINK,
                              .nlmsg_flags = 0,
                              .nlmsg_seq = 0,
                              .nlmsg_pid = 0});
    CHECK(sources::split_messages(tiny).empty());
    CHECK(sources::split_attributes(raw(nlattr{.nla_len = 2, .nla_type = 1})).empty());
    CHECK(sources::split_attributes(raw(nlattr{.nla_len = 400, .nla_type = 1})).empty());
}

TEST_CASE("The kernel tells about the loopback interface") {
    // Every network namespace has one, also that of a container in CI.
    const sources::SystemRoot root;
    FactList interfaces;
    sources::read_interfaces(root, interfaces);
    const auto found = table(std::move(interfaces));
    REQUIRE(found.contains("lo"));
    CHECK(found.at("lo").at("kind") == "loopback");
    CHECK(found.at("lo").contains("received"));

    FactList addresses;
    sources::read_addresses(root, addresses);
    const auto own = table(std::move(addresses));
    if (own.contains("127.0.0.1/8")) { // unless the loopback is down
        CHECK(own.at("127.0.0.1/8").at("interface") == "lo");
    }
}
