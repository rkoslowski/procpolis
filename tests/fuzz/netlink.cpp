// libFuzzer target: everything that reads what rtnetlink answers. The kernel writes it, but names
// of interfaces come from whoever creates them, and a parser must never read past the end. The
// first byte chooses the parser. Build with `cmake --preset fuzz`, run with `just fuzz netlink`.

#include <procpolis/sources/network.hpp>

#include <cstddef>
#include <cstdint>
#include <span>
#include <string>
#include <string_view>

using namespace procpolis::sources;

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    if (size == 0) {
        return 0;
    }
    const auto bytes = std::as_bytes(std::span{data + 1, size - 1});
    const InterfaceNames names{{1, "lo"}};
    FactList facts;
    switch (data[0] % 5) {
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
    default:
        parse_neighbors(bytes, names, facts);
        break;
    }
    (void)std::move(facts).take();
    return 0;
}
