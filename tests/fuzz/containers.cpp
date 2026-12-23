// libFuzzer target: a container's files and its conmon's command line, which whoever started the
// container writes. Build with `cmake --preset fuzz`, run with `just fuzz containers`.

#include <procpolis/sources/containers.hpp>

#include <array>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string_view>

using namespace procpolis::sources;

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    const std::string_view bytes{reinterpret_cast<const char*>(data),
                                 size}; // NOLINT(*-reinterpret-cast)
    if (const auto conmon = parse_conmon(bytes); conmon && conmon->id.empty()) {
        std::abort();
    }
    static constexpr std::array<std::string_view, 2> kPodman{"/storage", "/run/storage"};
    if (const auto config = parse_container_config(bytes, kPodman);
        config && config->host_folders.size() > 64) {
        std::abort();
    }
    static_cast<void>(parse_container_images(bytes));
    if (const auto images = parse_images(bytes);
        !images.empty() && images.front().names.size() > 16) {
        std::abort();
    }
    static_cast<void>(parse_network_helper("pasta", bytes));
    static_cast<void>(service_of(bytes));
    static_cast<void>(quadlet_source(bytes));
    const auto layers = parse_layers(bytes);
    if (!layers.empty() && (layers_below(layers, layers.front().id).count > 512 ||
                            layer_chain(layers, layers.front().id).size() > 513)) {
        std::abort();
    }
    return 0;
}
