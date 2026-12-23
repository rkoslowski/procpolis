// libFuzzer target: /.flatpak-info, which the person who started the app can write from outside its
// sandbox, and the files `metadata` and `deploy` of an installation in their home. Build with
// `cmake --preset fuzz`, run with `just fuzz flatpak`.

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
    if (extended_ref(bytes).size() > 1024) {
        std::abort();
    }
    static_cast<void>(is_runtime(bytes));
    if (const auto found = parse_deployment(bytes);
        found.name.size() > 256 || found.version.size() > 256 || found.origin.size() > 255) {
        std::abort();
    }
    return 0;
}
