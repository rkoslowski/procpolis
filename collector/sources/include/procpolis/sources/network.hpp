#pragma once

#include <procpolis/sources/fact_parsers.hpp>
#include <procpolis/sources/facts.hpp>
#include <procpolis/sources/system_root.hpp>

#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

// The network of this computer, as facts (ADR 0024): interfaces, addresses, routes, rules and
// neighbors. The parsers take what rtnetlink answered, so tests and the fuzzer can feed them
// anything.

namespace procpolis::sources {

/// Names of interfaces by their index, from the answer to RTM_GETLINK.
using InterfaceNames = std::map<int, std::string>;
[[nodiscard]] InterfaceNames interface_names(std::span<const std::byte> links);

/// What kind of hardware an interface is ("Wi-Fi", "wired"), or empty for a virtual one.
using HardwareOf = std::function<std::string(std::string_view name)>;

/// Group "interfaces": one item per interface, with its kind, state and traffic.
void parse_links(std::span<const std::byte> links, const HardwareOf& hardware, FactList& facts);
/// Group "addresses": one item per address, such as "192.0.2.7/24".
void parse_addresses(std::span<const std::byte> addresses, const InterfaceNames& names,
                     FactList& facts);
/// Group "routes", without the table "local" that only repeats the own addresses.
void parse_routes(std::span<const std::byte> routes, const InterfaceNames& names, FactList& facts);
/// Group "routing rules": which table decides, by priority.
void parse_rules(std::span<const std::byte> rules, FactList& facts);
/// Group "neighbors": computers on the same network that this one has talked to.
void parse_neighbors(std::span<const std::byte> neighbors, const InterfaceNames& names,
                     FactList& facts);

/// An interface with a radio, from the answer to NL80211_CMD_GET_INTERFACE.
struct WiFiInterface {
    std::uint32_t index{};
    std::string name;
    /// Raw bytes. Empty if it isn't connected.
    std::string network;
    /// In MHz.
    std::optional<std::uint32_t> frequency;
};
[[nodiscard]] std::vector<WiFiInterface> parse_wifi_interfaces(std::span<const std::byte> answer);

/// How well it hears its access point, from the answer to NL80211_CMD_GET_STATION.
struct WiFiLink {
    /// In dBm: -50 is strong, -80 weak.
    std::optional<std::int8_t> signal;
    /// Of what it sends, in Mbit/s.
    std::optional<double> speed;
};
[[nodiscard]] WiFiLink parse_wifi_stations(std::span<const std::byte> answer);

/// The number of a part of the kernel, from the answer to CTRL_CMD_GETFAMILY.
[[nodiscard]] std::optional<std::uint16_t> parse_family(std::span<const std::byte> answer);

/// Group "Wi-Fi": network, frequency, signal and speed, by interface.
void read_wifi(const SystemRoot& root, FactList& facts);

/// Readers for follow_facts(). Unlike the others, they ask the kernel, not files under the root
/// (only the kind of an interface comes from sys/class/net), so tests can't point them at fixtures.
/// Each takes microseconds.
[[nodiscard]] std::span<const FactReader> network_facts() noexcept;

void read_interfaces(const SystemRoot& root, FactList& facts);
void read_addresses(const SystemRoot& root, FactList& facts);

} // namespace procpolis::sources
