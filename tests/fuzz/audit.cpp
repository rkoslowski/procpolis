// libFuzzer target: any program with CAP_AUDIT_WRITE, and the message bus for its clients, can put
// almost any text into an audit record. Build with `cmake --preset fuzz`, run with `just fuzz
// audit`.

#include <procpolis/sources/audit.hpp>

#include <cstddef>
#include <cstdint>
#include <string>

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    // A copy of exactly this length, so that ASan notices every byte read past the end.
    const std::string text(data, data + size); // NOLINT(*-pointer-arithmetic)
    (void)procpolis::sources::parse_denial(text, size % 2 == 0);
    return 0;
}
