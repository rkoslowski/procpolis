// libFuzzer target: everything that reads what rtnetlink and sock_diag answer. The kernel writes
// it, but names of interfaces come from whoever creates them, and a parser must never read past the
// end. The first byte chooses the parser. Build with `cmake --preset fuzz`, run with `just fuzz
// netlink`.

#include <procpolis/sources/network.hpp>
#include <procpolis/sources/sockets.hpp>

#include <cstddef>
#include <cstdint>
#include <span>
#include <string>
#include <string_view>
#include <vector>

using namespace procpolis::sources;

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    if (size == 0) {
        return 0;
    }
    const auto bytes = std::as_bytes(std::span{data + 1, size - 1});
    const InterfaceNames names{{1, "lo"}};
    FactList facts;
    std::vector<procpolis::proto::SocketInfo> sockets;
    switch (data[0] % 11) {
    case 0:
        parse_links(bytes, [](std::string_view) { return std::string{"wired"}; }, facts);
        break;
    case 1:
        parse_addresses(bytes, names, facts);
        break;
    case 2:
        parse_routes(bytes, names, facts);
        break;
    case 3:
        parse_rules(bytes, facts);
        break;
    case 4:
        parse_inet_sockets(bytes, procpolis::proto::SocketKind::Tcp, sockets);
        break;
    case 5:
        parse_unix_sockets(bytes, sockets);
        break;
    case 6:
        (void)parse_wifi_interfaces(bytes);
        break;
    case 7:
        (void)parse_wifi_stations(bytes);
        break;
    case 8:
        (void)parse_family(bytes);
        break;
    case 9:
        // NOLINTNEXTLINE(*-reinterpret-cast)
        parse_netlink_sockets({reinterpret_cast<const char*>(bytes.data()), bytes.size()}, sockets);
        break;
    default:
        parse_neighbors(bytes, names, facts);
        break;
    }
    (void)std::move(facts).take();
    return 0;
}
