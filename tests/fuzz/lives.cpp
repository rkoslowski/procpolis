// libFuzzer target: a record from the eBPF program must never be read past its end.
// Build with `cmake --preset fuzz`, run with `just fuzz lives`.

#include <procpolis/sources/lives.hpp>

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <span>
#include <variant>
#include <vector>

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    // A copy of exactly this size, so AddressSanitizer notices a single byte too far.
    const std::vector<std::uint8_t> record(data, data + size); // NOLINT(*-pointer-arithmetic)
    const auto life = procpolis::sources::parse_life(std::as_bytes(std::span{record}));
    if (life) {
        const auto* exec = std::get_if<procpolis::sources::Exec>(&life->event);
        if (exec != nullptr && exec->path.contains('\0')) {
            std::abort(); // a path ends at its first NUL
        }
    }
    return 0;
}
