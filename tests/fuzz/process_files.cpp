// libFuzzer target: the parsers of files in /proc/PID. Every process chooses its own name, so part
// of them is written by whoever wants to. Build with `cmake --preset fuzz`, run with `just fuzz
// process_files`.

#include <procpolis/sources/process_parsers.hpp>

#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string_view>

using namespace procpolis::sources;

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    const std::string_view text{reinterpret_cast<const char*>(data),
                                size}; // NOLINT(*-reinterpret-cast)
    if (const auto stat = parse_process_stat(text)) {
        if (stat->state < 'A' || stat->state > 'z') {
            std::abort();
        }
    }
    if (const auto status = parse_process_status(text)) {
        if (status->rights.groups.size() > size) {
            std::abort();
        }
    }
    if (parse_id_map(text).size() % 3 != 0) {
        std::abort();
    }
    (void)parse_namespace(text);
    (void)parse_cgroup(text);
    (void)parse_process_io(text);
    (void)parse_open_kind(text);
    (void)parse_link_inode(text);
    if (parse_memory_name(text).size() > size) {
        std::abort();
    }
    (void)parse_input_device(text);
    (void)parse_camera(text);
    (void)parse_microphone(text);
    (void)parse_waited(text);
    if (parse_process_maps(text).code.size() > size) {
        std::abort();
    }
    (void)parse_bpf_program(text);
    if (const auto client = parse_gpu_client(text);
        client && (!std::isfinite(client->busy) || !std::isfinite(client->memory))) {
        std::abort(); // readers of the stream reject the whole frame
    }
    return 0;
}
