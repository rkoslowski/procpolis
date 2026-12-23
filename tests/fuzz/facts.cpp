// libFuzzer target: every parser of fact files. The kernel writes most of them, but names in them
// come from drivers, devices and whoever installs a boot entry. The first byte chooses the parser.
// Build with `cmake --preset fuzz`, run with `just fuzz facts`.

#include <procpolis/sources/fact_parsers.hpp>

#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string_view>

using namespace procpolis::sources;

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    static constexpr std::array<void (*)(std::string_view, FactList&), 35> kParsers{
        parse_meminfo,
        parse_vmstat,
        [](std::string_view text, FactList& facts) { parse_stat(text, 100, facts); },
        parse_loadavg,
        [](std::string_view text, FactList& facts) { parse_pressure("cpu", text, facts); },
        parse_interrupts,
        parse_softirqs,
        parse_swaps,
        parse_modules,
        parse_schedstat,
        parse_microphones,
        [](std::string_view text, FactList& facts) { parse_buddyinfo(text, 4096, facts); },
        [](std::string_view text, FactList& facts) { parse_slabinfo(text, 4096, facts); },
        [](std::string_view text, FactList& facts) {
            facts.number("", "", parse_cache_size(text).value_or(0));
        },
        parse_kernel_config,
        [](std::string_view text, FactList& facts) { facts.text("", "", chosen_word(text)); },
        [](std::string_view text, FactList& facts) { facts.text("", "", value_of(text, "a")); },
        [](std::string_view text, FactList& facts) {
            facts.text("", "", kernel_parameter(text, "a"));
        },
        [](std::string_view text, FactList& facts) { parse_group_time("/", text, facts); },
        [](std::string_view text, FactList& facts) { parse_group_processors("/", text, facts); },
        [](std::string_view text, FactList& facts) {
            parse_group_disks("/", text, [](std::string_view) { return true; }, facts);
        },
        [](std::string_view text, FactList& facts) { parse_group_waiting("/", "", text, facts); },
        [](std::string_view text, FactList& facts) { parse_group_number("/", "", text, facts); },
        [](std::string_view text, FactList& facts) { parse_group_frozen("/", text, facts); },
        [](std::string_view text, FactList& facts) { parse_group_cpuset("/", text, "0-3", facts); },
        [](std::string_view text, FactList& facts) { facts.text("", "", parse_input_kind(text)); },
        [](std::string_view text, FactList& facts) {
            facts.number("", "", static_cast<double>(count_cron_jobs(text)));
        },
        [](std::string_view text, FactList& facts) { facts.text("", "", pstore_reason(text)); },
        [](std::string_view text, FactList& facts) {
            facts.text("", "", udev_property(text, "ID_MODEL_FROM_DATABASE"));
        },
        [](std::string_view text, FactList& facts) { facts.text("", "", usb_class_name(text)); },
        [](std::string_view text, FactList& facts) {
            facts.text("", "", block_kind(text, text.size() % 2 == 0, text, text));
        },
        [](std::string_view text, FactList& facts) {
            if (const auto clock = current_clock(text)) {
                facts.number("", "", *clock);
            }
        },
        [](std::string_view text, FactList& facts) {
            for (const auto& subvolume : mount_subvolumes(text)) {
                facts.text(subvolume.source, subvolume.name, "");
            }
        },
        [](std::string_view text, FactList& facts) {
            if (const auto lock = parse_lock(text)) {
                facts.text(lock->device, lock->kind, "");
            }
        },
        [](std::string_view text, FactList& facts) { parse_disk_traffic("sda", text, facts); },
    };
    if (size == 0) {
        return 0;
    }
    const std::string_view text{reinterpret_cast<const char*>(data),
                                size}; // NOLINT(*-reinterpret-cast)
    FactList facts;
    kParsers[data[0] % kParsers.size()](text.substr(1), facts); // NOLINT(*-pointer-arithmetic)
    for (const auto& fact : std::move(facts).take()) {
        if (!std::isfinite(fact.number)) {
            std::abort(); // readers of the stream reject the whole frame
        }
    }
    return 0;
}
