// libFuzzer target: what a file is, from its first bytes. Anyone who may write a file with an
// execute bit chooses them. Build with `cmake --preset fuzz`, run with `just fuzz programs`.

#include <procpolis/sources/programs.hpp>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string>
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
    // The same bytes as the whole file: the start, and what read_at fetches further in.
    static_cast<void>(read_hardening(bytes.substr(0, std::min<std::size_t>(size, kProgramHead)),
                                     [&](std::uint64_t offset, std::size_t length) {
                                         return offset >= size
                                                    ? std::string{}
                                                    : std::string{bytes.substr(offset, length)};
                                     }));
    return 0;
}
