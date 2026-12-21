// libFuzzer target: records about signals and file accesses must never be read past their end.
// Build with `cmake --preset fuzz`, run with `just fuzz kernel_records`.

#include <procpolis/sources/accesses.hpp>
#include <procpolis/sources/signals.hpp>

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <span>
#include <vector>

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    // A copy of exactly this size, so AddressSanitizer notices a single byte too far.
    const std::vector<std::uint8_t> copy(data, data + size); // NOLINT(*-pointer-arithmetic)
    const auto record = std::as_bytes(std::span{copy});
    const auto signal = procpolis::sources::parse_signal(record);
    const auto access = procpolis::sources::parse_access(record);
    if ((signal && (signal->command + signal->sender_command).contains('\0')) ||
        (access && access->path.contains('\0'))) {
        std::abort(); // a text ends at its first NUL
    }
    return 0;
}
