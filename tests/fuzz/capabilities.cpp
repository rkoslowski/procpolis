// libFuzzer target: root in any container can write this attribute, with any content.
// Build with `cmake --preset fuzz`, run with `just fuzz capabilities`.

#include <procpolis/sources/capabilities.hpp>

#include <cstddef>
#include <cstdint>
#include <string>

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    // A copy of exactly this length, so that ASan notices every byte read past the end.
    const std::string value(data, data + size); // NOLINT(*-pointer-arithmetic)
    (void)procpolis::sources::parse_capabilities(value);
    return 0;
}
