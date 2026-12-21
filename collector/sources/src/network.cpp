#include <procpolis/sources/network.hpp>

#include <procpolis/sources/netlink.hpp>

#include <arpa/inet.h>
#include <linux/fib_rules.h>
#include <linux/genetlink.h>
#include <linux/if_addr.h>
#include <linux/if_arp.h>
#include <linux/if_link.h>
#include <linux/neighbour.h>
#include <linux/netlink.h>
#include <linux/nl80211.h>
#include <linux/rtnetlink.h>
#include <sys/socket.h>

#include <algorithm>
#include <array>
#include <cstdint>
#include <format>
#include <optional>
#include <ranges>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace procpolis::sources {

namespace {

using proto::FactUnit;
using Bytes = std::span<const std::byte>;

/// A string attribute, without its NUL.
std::string_view text_of(Bytes data) {
    const std::string_view text{reinterpret_cast<const char*>(data.data()),
                                data.size()}; // NOLINT(*-reinterpret-cast)
    return text.substr(0, text.find('\0'));
}

template <typename T>
std::optional<T> number_of(Bytes data) {
    return read_struct<T>(data);
}

/// An attribute of a type, or nothing.
std::optional<Bytes> find(const std::vector<NetlinkAttribute>& attributes, std::uint16_t type) {
    const auto found = std::ranges::find(attributes, type, &NetlinkAttribute::type);
    return found == attributes.end() ? std::nullopt : std::optional{found->data};
}

/// An IPv4 or IPv6 address as text, or empty.
std::string address_text(int family, Bytes data) {
    std::array<char, INET6_ADDRSTRLEN> text{};
    const bool fits =
        (family == AF_INET && data.size() == 4) || (family == AF_INET6 && data.size() == 16);
    if (!fits || ::inet_ntop(family, data.data(), text.data(), text.size()) == nullptr) {
        return {};
    }
    return text.data();
}

/// A hardware address such as "52:54:00:12:34:56".
std::string hardware_text(Bytes data) {
    constexpr std::size_t kLongest = 32;
    std::string text;
    for (const std::byte part : data.first(std::min(data.size(), kLongest))) {
        text += std::format("{}{:02x}", text.empty() ? "" : ":", static_cast<unsigned>(part));
    }
    return text;
}

std::string_view family_name(int family) {
    return family == AF_INET ? "IPv4" : family == AF_INET6 ? "IPv6" : "other";
}

std::string name_of(const InterfaceNames& names, int index) {
    const auto found = names.find(index);
    return found == names.end() ? std::format("number {}", index) : found->second;
}

std::string_view operstate_name(std::uint8_t state) {
    static constexpr std::array<std::string_view, 7> kNames{
        "unknown", "not present", "down", "lower layer down", "testing", "dormant", "up"};
    return state < kNames.size() ? kNames.at(state) : "unknown";
}

std::string_view scope_name(std::uint8_t scope) {
    switch (scope) {
    case RT_SCOPE_UNIVERSE:
        return "global";
    case RT_SCOPE_SITE:
        return "site";
    case RT_SCOPE_LINK:
        return "link";
    case RT_SCOPE_HOST:
        return "host";
    default:
        return "nowhere";
    }
}

std::string table_name(std::uint32_t table) {
    switch (table) {
    case RT_TABLE_MAIN:
        return "main";
    case RT_TABLE_DEFAULT:
        return "default";
    case RT_TABLE_LOCAL:
        return "local";
    default:
        return std::format("table {}", table);
    }
}

std::string protocol_name(std::uint8_t protocol) {
    switch (protocol) {
    case RTPROT_REDIRECT:
        return "redirect";
    case RTPROT_KERNEL:
        return "kernel";
    case RTPROT_BOOT:
        return "at boot";
    case RTPROT_STATIC:
        return "by hand";
    case RTPROT_RA:
        return "router advertisement";
    case RTPROT_DHCP:
        return "DHCP";
    default:
        return std::format("number {}", protocol);
    }
}

std::string_view route_type_name(std::uint8_t type) {
    static constexpr std::array<std::string_view, 11> kNames{
        "none",      "unicast",     "local",    "broadcast", "anycast", "multicast",
        "blackhole", "unreachable", "prohibit", "throw",     "nat"};
    return type < kNames.size() ? kNames.at(type) : "other";
}

std::string_view neighbor_state(std::uint16_t state) {
    // Bits, but only one is set at a time.
    for (const auto& [bit, name] : std::array<std::pair<std::uint16_t, std::string_view>, 8>{{
             {NUD_REACHABLE, "reachable"},
             {NUD_STALE, "stale"},
             {NUD_DELAY, "delay"},
             {NUD_PROBE, "probe"},
             {NUD_FAILED, "failed"},
             {NUD_INCOMPLETE, "incomplete"},
             {NUD_PERMANENT, "permanent"},
             {NUD_NOARP, "no ARP"},
         }}) {
        if ((state & bit) != 0) {
            return name;
        }
    }
    return "none";
}

/// The first eight counters of struct rtnl_link_stats64. Newer kernels have more, older ones fewer
/// at the end: these have been there since 2.6.35.
struct LinkStats {
    std::uint64_t rx_packets;
    std::uint64_t tx_packets;
    std::uint64_t rx_bytes;
    std::uint64_t tx_bytes;
    std::uint64_t rx_errors;
    std::uint64_t tx_errors;
    std::uint64_t rx_dropped;
    std::uint64_t tx_dropped;
};

std::string prefix_text(int family, Bytes data, std::uint8_t length) {
    if (length == 0 && data.empty()) {
        return "default";
    }
    const auto address = address_text(family, data);
    return address.empty() ? std::string{} : std::format("{}/{}", address, length);
}

/// Asks the kernel and hands the answer to `parse`. Without an answer, there are no facts.
template <typename Header, typename Parse>
void ask(std::uint16_t type, const Header& header, int protocol, Parse parse) {
    auto socket = Netlink::open(protocol);
    if (!socket) {
        return;
    }
    if (const auto answer = socket->dump(type, bytes_of(header))) {
        parse(std::span<const std::byte>{*answer}, *socket);
    }
}

/// The names of all interfaces, from a socket that is already open.
InterfaceNames names_from(Netlink& socket) {
    const ifinfomsg everything{};
    const auto links = socket.dump(RTM_GETLINK, bytes_of(everything));
    return links ? interface_names(*links) : InterfaceNames{};
}

} // namespace

InterfaceNames interface_names(std::span<const std::byte> links) {
    InterfaceNames names;
    for (const auto& message : split_messages(links)) {
        const auto info = read_struct<ifinfomsg>(message.payload);
        if (message.type != RTM_NEWLINK || !info) {
            continue;
        }
        if (const auto name = find(attributes_after<ifinfomsg>(message.payload), IFLA_IFNAME)) {
            names.insert_or_assign(info->ifi_index, std::string{text_of(*name)});
        }
    }
    return names;
}

void parse_links(std::span<const std::byte> links, const HardwareOf& hardware, FactList& facts) {
    const auto names = interface_names(links);
    for (const auto& message : split_messages(links)) {
        const auto info = read_struct<ifinfomsg>(message.payload);
        if (message.type != RTM_NEWLINK || !info) {
            continue;
        }
        const auto attributes = attributes_after<ifinfomsg>(message.payload);
        const auto name_data = find(attributes, IFLA_IFNAME);
        if (!name_data) {
            continue;
        }
        const std::string name{text_of(*name_data)};
        facts.number(name, "index", info->ifi_index);
        std::string kind;
        if (const auto linkinfo = find(attributes, IFLA_LINKINFO)) {
            if (const auto driver = find(split_attributes(*linkinfo), IFLA_INFO_KIND)) {
                kind = text_of(*driver); // bridge, veth, wireguard, tun, vlan ...
            }
        }
        if (kind.empty()) {
            kind = (info->ifi_flags & IFF_LOOPBACK) != 0 ? "loopback" : hardware(name);
        }
        facts.text(name, "kind", kind.empty() ? "virtual" : kind);
        if (const auto state = find(attributes, IFLA_OPERSTATE)) {
            facts.text(name, "state", operstate_name(number_of<std::uint8_t>(*state).value_or(0)));
        }
        if (const auto mtu = find(attributes, IFLA_MTU).and_then(number_of<std::uint32_t>)) {
            facts.number(name, "largest packet", *mtu, FactUnit::Bytes);
        }
        if (const auto address = find(attributes, IFLA_ADDRESS);
            address && info->ifi_type != ARPHRD_LOOPBACK) {
            facts.text(name, "hardware address", hardware_text(*address));
        }
        if (const auto master = find(attributes, IFLA_MASTER).and_then(number_of<std::uint32_t>)) {
            facts.text(name, "part of", name_of(names, static_cast<int>(*master)));
        }
        if (const auto xdp = find(attributes, IFLA_XDP)) {
            const auto inner = split_attributes(*xdp);
            const auto mode =
                find(inner, IFLA_XDP_ATTACHED).and_then(number_of<std::uint8_t>).value_or(0);
            const auto program = find(inner, IFLA_XDP_PROG_ID).and_then(number_of<std::uint32_t>);
            if (mode != XDP_ATTACHED_NONE) {
                facts.text(name, "eBPF packet filter (XDP)",
                           std::format("{}{}", program ? std::format("program {}, ", *program) : "",
                                       mode == XDP_ATTACHED_HW    ? "in the network card"
                                       : mode == XDP_ATTACHED_SKB ? "in the kernel"
                                       : mode == XDP_ATTACHED_DRV ? "in the driver"
                                                                  : "in several places"));
            }
        }
        if (const auto stats = find(attributes, IFLA_STATS64).and_then(number_of<LinkStats>)) {
            facts.counter(name, "received", static_cast<double>(stats->rx_bytes), FactUnit::Bytes);
            facts.counter(name, "sent", static_cast<double>(stats->tx_bytes), FactUnit::Bytes);
            facts.counter(name, "packets received", static_cast<double>(stats->rx_packets));
            facts.counter(name, "packets sent", static_cast<double>(stats->tx_packets));
            facts.counter(name, "errors", static_cast<double>(stats->rx_errors + stats->tx_errors));
            facts.counter(name, "dropped",
                          static_cast<double>(stats->rx_dropped + stats->tx_dropped));
        }
    }
}

void parse_addresses(std::span<const std::byte> addresses, const InterfaceNames& names,
                     FactList& facts) {
    for (const auto& message : split_messages(addresses)) {
        const auto info = read_struct<ifaddrmsg>(message.payload);
        if (message.type != RTM_NEWADDR || !info) {
            continue;
        }
        const auto attributes = attributes_after<ifaddrmsg>(message.payload);
        // On a point-to-point link, IFA_ADDRESS is the other end, and IFA_LOCAL our own.
        const auto own =
            find(attributes, IFA_LOCAL).or_else([&] { return find(attributes, IFA_ADDRESS); });
        const auto address =
            own ? prefix_text(info->ifa_family, *own, info->ifa_prefixlen) : std::string{};
        if (address.empty() || address == "default") {
            continue;
        }
        const auto flags = find(attributes, IFA_FLAGS)
                               .and_then(number_of<std::uint32_t>)
                               .value_or(info->ifa_flags);
        facts.text(address, "interface", name_of(names, static_cast<int>(info->ifa_index)));
        facts.text(address, "family", family_name(info->ifa_family));
        facts.text(address, "scope", scope_name(info->ifa_scope));
        facts.text(address, "assigned", (flags & IFA_F_PERMANENT) != 0 ? "fixed" : "for a time");
        if ((flags & IFA_F_TEMPORARY) != 0) {
            facts.text(address, "privacy", "temporary, changes now and then");
        }
    }
}

void parse_routes(std::span<const std::byte> routes, const InterfaceNames& names, FactList& facts) {
    for (const auto& message : split_messages(routes)) {
        const auto info = read_struct<rtmsg>(message.payload);
        if (message.type != RTM_NEWROUTE || !info || (info->rtm_flags & RTM_F_CLONED) != 0) {
            continue;
        }
        const auto attributes = attributes_after<rtmsg>(message.payload);
        const auto table = find(attributes, RTA_TABLE)
                               .and_then(number_of<std::uint32_t>)
                               .value_or(info->rtm_table);
        if (table == RT_TABLE_LOCAL) {
            continue;
        }
        const auto destination = prefix_text(
            info->rtm_family, find(attributes, RTA_DST).value_or(Bytes{}), info->rtm_dst_len);
        if (destination.empty()) {
            continue;
        }
        const auto device = find(attributes, RTA_OIF).and_then(number_of<std::uint32_t>);
        const auto metric = find(attributes, RTA_PRIORITY).and_then(number_of<std::uint32_t>);
        // The same destination can have several routes, which differ in where they lead and their
        // metric.
        auto item = std::format("{}: {}", table_name(table), destination);
        if (device) {
            item += std::format(" on {}", name_of(names, static_cast<int>(*device)));
        }
        if (metric.value_or(0) != 0) {
            item += std::format(", metric {}", *metric);
        }
        facts.text(item, "family", family_name(info->rtm_family));
        facts.text(item, "type", route_type_name(info->rtm_type));
        facts.text(item, "learned", protocol_name(info->rtm_protocol));
        facts.text(item, "scope", scope_name(info->rtm_scope));
        if (const auto gateway = find(attributes, RTA_GATEWAY)) {
            facts.text(item, "gateway", address_text(info->rtm_family, *gateway));
        }
        if (device) {
            facts.text(item, "interface", name_of(names, static_cast<int>(*device)));
        }
        if (metric) {
            facts.number(item, "metric", *metric);
        }
        if (const auto source = find(attributes, RTA_PREFSRC)) {
            facts.text(item, "own address", address_text(info->rtm_family, *source));
        }
        if (find(attributes, RTA_MULTIPATH)) {
            facts.text(item, "ways", "several"); // shortcut: the single ways aren't listed yet
        }
    }
}

void parse_rules(std::span<const std::byte> rules, FactList& facts) {
    for (const auto& message : split_messages(rules)) {
        const auto info = read_struct<fib_rule_hdr>(message.payload);
        if (message.type != RTM_NEWRULE || !info) {
            continue;
        }
        const auto attributes = attributes_after<fib_rule_hdr>(message.payload);
        const auto priority =
            find(attributes, FRA_PRIORITY).and_then(number_of<std::uint32_t>).value_or(0);
        const auto item = std::format("{}, priority {}", family_name(info->family), priority);
        facts.number(item, "priority", priority);
        switch (info->action) {
        case FR_ACT_TO_TBL: {
            const auto table = find(attributes, FRA_TABLE)
                                   .and_then(number_of<std::uint32_t>)
                                   .value_or(info->table);
            facts.text(item, "action", std::format("look up {}", table_name(table)));
            break;
        }
        case FR_ACT_GOTO:
            facts.text(item, "action", "go to another rule");
            break;
        case FR_ACT_NOP:
            facts.text(item, "action", "nothing");
            break;
        case FR_ACT_BLACKHOLE:
            facts.text(item, "action", "drop");
            break;
        case FR_ACT_UNREACHABLE:
            facts.text(item, "action", "unreachable");
            break;
        case FR_ACT_PROHIBIT:
            facts.text(item, "action", "prohibited");
            break;
        default:
            facts.text(item, "action", std::format("number {}", info->action));
            break;
        }
        if (const auto source = find(attributes, FRA_SRC)) {
            facts.text(item, "from", prefix_text(info->family, *source, info->src_len));
        }
        if (const auto destination = find(attributes, FRA_DST)) {
            facts.text(item, "to", prefix_text(info->family, *destination, info->dst_len));
        }
        if (const auto mark = find(attributes, FRA_FWMARK).and_then(number_of<std::uint32_t>)) {
            facts.number(item, "firewall mark", *mark);
        }
        if (const auto input = find(attributes, FRA_IIFNAME)) {
            facts.text(item, "coming in on", text_of(*input));
        }
        if (const auto output = find(attributes, FRA_OIFNAME)) {
            facts.text(item, "going out on", text_of(*output));
        }
        if ((info->flags & FIB_RULE_INVERT) != 0) {
            facts.text(item, "inverted", "yes: for everything that doesn't match");
        }
    }
}

void parse_neighbors(std::span<const std::byte> neighbors, const InterfaceNames& names,
                     FactList& facts) {
    for (const auto& message : split_messages(neighbors)) {
        const auto info = read_struct<ndmsg>(message.payload);
        // Without ARP, the entries are made up: multicast and the loopback.
        if (message.type != RTM_NEWNEIGH || !info || (info->ndm_state & NUD_NOARP) != 0) {
            continue;
        }
        const auto attributes = attributes_after<ndmsg>(message.payload);
        const auto address = find(attributes, NDA_DST).transform([&](Bytes data) {
            return address_text(info->ndm_family, data);
        });
        if (!address || address->empty()) {
            continue;
        }
        facts.text(*address, "interface", name_of(names, info->ndm_ifindex));
        facts.text(*address, "family", family_name(info->ndm_family));
        facts.text(*address, "state", neighbor_state(info->ndm_state));
        if (const auto hardware = find(attributes, NDA_LLADDR)) {
            facts.text(*address, "hardware address", hardware_text(*hardware));
        }
        if ((info->ndm_flags & NTF_ROUTER) != 0) {
            facts.text(*address, "router", "yes");
        }
    }
}

std::vector<WiFiInterface> parse_wifi_interfaces(std::span<const std::byte> answer) {
    std::vector<WiFiInterface> interfaces;
    for (const auto& message : split_messages(answer)) {
        const auto attributes = attributes_after<genlmsghdr>(message.payload);
        const auto index =
            find(attributes, NL80211_ATTR_IFINDEX).and_then(number_of<std::uint32_t>);
        const auto name = find(attributes, NL80211_ATTR_IFNAME);
        if (!index || !name) {
            continue;
        }
        interfaces.push_back(
            {.index = *index,
             .name = std::string{text_of(*name)},
             .network = {},
             .frequency =
                 find(attributes, NL80211_ATTR_WIPHY_FREQ).and_then(number_of<std::uint32_t>)});
        if (const auto network = find(attributes, NL80211_ATTR_SSID)) {
            // Up to 32 bytes of anything, without a NUL at the end.
            interfaces.back().network.assign(
                reinterpret_cast<const char*>(network->data()), // NOLINT(*-reinterpret-cast)
                network->size());
        }
    }
    return interfaces;
}

WiFiLink parse_wifi_stations(std::span<const std::byte> answer) {
    WiFiLink link;
    for (const auto& message : split_messages(answer)) {
        const auto info =
            find(attributes_after<genlmsghdr>(message.payload), NL80211_ATTR_STA_INFO);
        if (!info) {
            continue;
        }
        const auto station = split_attributes(*info);
        link.signal = find(station, NL80211_STA_INFO_SIGNAL).and_then(number_of<std::int8_t>);
        if (const auto rate = find(station, NL80211_STA_INFO_TX_BITRATE)) {
            constexpr double kPerSecond = 10; // in steps of 100 kbit/s
            link.speed = find(split_attributes(*rate), NL80211_RATE_INFO_BITRATE32)
                             .and_then(number_of<std::uint32_t>)
                             .transform([](std::uint32_t steps) { return steps / kPerSecond; });
        }
    }
    return link;
}

std::optional<std::uint16_t> parse_family(std::span<const std::byte> answer) {
    for (const auto& message : split_messages(answer)) {
        if (const auto id = find(attributes_after<genlmsghdr>(message.payload), CTRL_ATTR_FAMILY_ID)
                                .and_then(number_of<std::uint16_t>)) {
            return id;
        }
    }
    return std::nullopt;
}

void read_wifi(const SystemRoot& root, FactList& facts) {
    // Without a radio, nobody asks: the question alone could make the kernel load a module.
    if (std::ranges::none_of(root.list("sys/class/net"), [&](const auto& name) {
            return std::ranges::contains(root.list("sys/class/net/" + name), "wireless");
        })) {
        return;
    }
    auto socket = Netlink::open(NETLINK_GENERIC);
    if (!socket) {
        return;
    }
    // Generic netlink: many parts of the kernel share one protocol, and each has a number that is
    // only known while it runs. So the first question is for the number of nl80211, by name.
    struct FamilyQuestion {
        genlmsghdr header{.cmd = CTRL_CMD_GETFAMILY, .version = 1, .reserved = 0};
        nlattr attribute{.nla_len = sizeof(nlattr) + sizeof("nl80211"),
                         .nla_type = CTRL_ATTR_FAMILY_NAME};
        std::array<char, sizeof("nl80211")> name{"nl80211"};
    };
    const auto family = socket->ask(GENL_ID_CTRL, bytes_of(FamilyQuestion{}))
                            .transform([](const auto& answer) { return parse_family(answer); })
                            .value_or(std::nullopt);
    if (!family) {
        return;
    }
    const auto interfaces = socket->dump(
        *family,
        bytes_of(genlmsghdr{.cmd = NL80211_CMD_GET_INTERFACE, .version = 0, .reserved = 0}));
    if (!interfaces) {
        return;
    }
    for (const auto& interface : parse_wifi_interfaces(*interfaces)) {
        struct StationQuestion {
            genlmsghdr header{.cmd = NL80211_CMD_GET_STATION, .version = 0, .reserved = 0};
            nlattr attribute{.nla_len = sizeof(nlattr) + sizeof(std::uint32_t),
                             .nla_type = NL80211_ATTR_IFINDEX};
            std::uint32_t index{};
        };
        StationQuestion question;
        question.index = interface.index;
        const auto stations = socket->dump(*family, bytes_of(question));
        const auto link = stations ? parse_wifi_stations(*stations) : WiFiLink{};
        facts.text(interface.name, "network", interface.network);
        if (interface.frequency) {
            facts.number(interface.name, "frequency", *interface.frequency * 1e6, FactUnit::Hertz);
        }
        if (link.signal) {
            facts.number(interface.name, "signal in dBm", *link.signal);
        }
        if (link.speed) {
            facts.number(interface.name, "speed in Mbit/s", *link.speed);
        }
    }
}

void read_routes(const SystemRoot& root, FactList& facts);
void read_rules(const SystemRoot& root, FactList& facts);
void read_neighbors(const SystemRoot& root, FactList& facts);

std::span<const FactReader> network_facts() noexcept {
    static constexpr std::array kReaders{
        FactReader{.group = "interfaces", .read = read_interfaces},
        FactReader{.group = "addresses", .read = read_addresses},
        FactReader{.group = "routes", .read = read_routes},
        FactReader{.group = "routing rules", .read = read_rules},
        FactReader{.group = "neighbors", .read = read_neighbors},
    };
    return kReaders;
}

void read_interfaces(const SystemRoot& root, FactList& facts) {
    const auto hardware = [&](std::string_view name) -> std::string {
        if (name.empty() || name.find('/') != std::string_view::npos || name.starts_with('.')) {
            return {};
        }
        const auto entries = root.list(std::format("sys/class/net/{}", name));
        if (std::ranges::contains(entries, "wireless")) {
            return "Wi-Fi";
        }
        return std::ranges::contains(entries, "device") ? "wired" : std::string{};
    };
    ask(RTM_GETLINK, ifinfomsg{}, NETLINK_ROUTE,
        [&](std::span<const std::byte> links, Netlink&) { parse_links(links, hardware, facts); });
}

void read_addresses(const SystemRoot& /*root*/, FactList& facts) {
    ask(RTM_GETADDR, ifaddrmsg{}, NETLINK_ROUTE,
        [&](std::span<const std::byte> answer, Netlink& socket) {
            parse_addresses(answer, names_from(socket), facts);
        });
}

void read_routes(const SystemRoot& /*root*/, FactList& facts) {
    ask(RTM_GETROUTE, rtmsg{}, NETLINK_ROUTE,
        [&](std::span<const std::byte> answer, Netlink& socket) {
            parse_routes(answer, names_from(socket), facts);
        });
}

void read_rules(const SystemRoot& /*root*/, FactList& facts) {
    ask(RTM_GETRULE, fib_rule_hdr{}, NETLINK_ROUTE,
        [&](std::span<const std::byte> answer, Netlink&) { parse_rules(answer, facts); });
}

void read_neighbors(const SystemRoot& /*root*/, FactList& facts) {
    ask(RTM_GETNEIGH, ndmsg{}, NETLINK_ROUTE,
        [&](std::span<const std::byte> answer, Netlink& socket) {
            parse_neighbors(answer, names_from(socket), facts);
        });
}

} // namespace procpolis::sources
