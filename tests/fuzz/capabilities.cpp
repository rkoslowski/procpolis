// libFuzzer target: the parsers of extended attributes. Root in any container can write
// security.capability, and the owner of a file its ACLs, with any content.
// Build with `cmake --preset fuzz`, run with `just fuzz capabilities`.

#include <procpolis/sources/capabilities.hpp>
#include <procpolis/sources/xattrs.hpp>

#include <cstddef>
#include <cstdint>
#include <string>

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    // A copy of exactly this length, so that ASan notices every byte read past the end.
    const std::string value(data, data + size); // NOLINT(*-pointer-arithmetic)
    (void)procpolis::sources::parse_capabilities(value);
    (void)procpolis::sources::parse_acl(value);
    return 0;
}
