// libFuzzer target: what a file is, from its first bytes. Anyone who may write a file with an
// execute bit chooses them. Build with `cmake --preset fuzz`, run with `just fuzz programs`.

#include <procpolis/sources/programs.hpp>

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string_view>

using namespace procpolis::sources;

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    const std::string_view bytes{reinterpret_cast<const char*>(data),
                                 size}; // NOLINT(*-reinterpret-cast)
    for (const std::string_view name : {"program", "lib.so.1"}) {
        if (parse_program(bytes, name).interpreter.size() > 64) {
            std::abort();
        }
    }
    return 0;
}
