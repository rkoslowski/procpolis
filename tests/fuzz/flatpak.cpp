// libFuzzer target: /.flatpak-info, which the person who started the app can write from outside its
// sandbox. Build with `cmake --preset fuzz`, run with `just fuzz flatpak`.

#include <procpolis/sources/flatpak.hpp>

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string_view>

using namespace procpolis::sources;

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    const std::string_view bytes{reinterpret_cast<const char*>(data),
                                 size}; // NOLINT(*-reinterpret-cast)
    if (const auto info = parse_flatpak_info(bytes);
        info &&
        (info->app.empty() || info->filesystems.size() > 64 || info->session_bus.size() > 64)) {
        std::abort();
    }
    return 0;
}
