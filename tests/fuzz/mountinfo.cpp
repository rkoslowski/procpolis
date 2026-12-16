// libFuzzer target: the mount table contains paths that any user who may mount can choose.
// Build with `cmake --preset fuzz`, run with `just fuzz mountinfo`.

#include <procpolis/sources/mounts.hpp>

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string>

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    const std::string text(data, data + size); // NOLINT(*-pointer-arithmetic)
    for (const auto& mount : procpolis::sources::parse_mountinfo(text)) {
        if (!mount.point.starts_with('/') || mount.fs_type.empty()) {
            std::abort(); // the parser promises both
        }
    }
    return 0;
}
