// libFuzzer target: splitting an inotify buffer must never read outside it.
// Build with `cmake --preset fuzz`, run with `just fuzz inotify_events`.

#include <procpolis/sources/inotify.hpp>

#include <cstddef>
#include <cstdint>
#include <span>
#include <vector>

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    // A copy of exactly this size, so AddressSanitizer notices a single byte too far.
    const std::vector<char> buffer(data, data + size); // NOLINT(*-pointer-arithmetic)
    std::size_t sink = 0;
    for (const auto& event : procpolis::sources::parse_inotify_events(buffer)) {
        for (const char c : event.name) {
            sink += static_cast<unsigned char>(c);
        }
    }
    volatile std::size_t keep = sink; // stops the compiler from optimizing the reads away
    (void)keep;
    return 0;
}
