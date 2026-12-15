// libFuzzer target: a recording can come from anywhere.
// Build with `cmake --preset fuzz`, run with `just fuzz recording`.

#include <procpolis/record/reader.hpp>
#include <procpolis/record/replay.hpp>
#include <procpolis/record/snapshot.hpp>

#include <cstddef>
#include <cstdint>

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    procpolis::record::RecordingReader reader{{data, size}};
    procpolis::record::Replay replay;
    while (const auto message = reader.next()) {
        // Goes on after an error, to reach as much code as possible.
        (void)replay.apply(*message);
    }
    (void)procpolis::record::state_hash(replay.snapshot());
    return 0;
}
