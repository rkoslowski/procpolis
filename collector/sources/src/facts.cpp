#include <procpolis/sources/facts.hpp>

#include "container_facts.hpp"
#include "device_facts.hpp"
#include "group_facts.hpp"
#include "kernel_facts.hpp"
#include "lock_facts.hpp"
#include "repeat.hpp"
#include "time_facts.hpp"
#include "user_facts.hpp"

#include <procpolis/sources/network.hpp>

#include <unistd.h>

#include <array>
#include <cstdint>
#include <format>
#include <map>
#include <string>
#include <utility>

namespace procpolis::sources {

namespace {

using proto::FactUnit;

// Dividing by these gives the closest double there is. Multiplying by 0.001 doesn't.
constexpr double kMilli = 1e3;
constexpr double kMicro = 1e6;
constexpr double kHertzPerKilohertz = 1e3;

/// The content of a file that holds one number, divided by `parts` (per unit). Nothing if there is
/// no such file or the device behind it doesn't answer.
std::optional<double> read_number(const SystemRoot& root, const std::string& path,
                                  double parts = 1) {
    const auto number = parse_real(root.read_word(path));
    return number ? std::optional{*number / parts} : std::nullopt;
}

/// The directories of the processors: cpu0, cpu1, … but not cpufreq and cpuidle.
std::vector<std::string> processors(const SystemRoot& root) {
    auto names = root.list("sys/devices/system/cpu");
    std::erase_if(names, [](const std::string& name) {
        return name.size() < 4 || !name.starts_with("cpu") ||
               name.find_first_not_of("0123456789", 3) != std::string::npos;
    });
    return names;
}

void read_cpu(const SystemRoot& root, FactList& facts) {
    static const auto ticks_per_second = static_cast<double>(::sysconf(_SC_CLK_TCK));
    parse_stat(root.read("proc/stat").value_or(""), ticks_per_second, facts);
    for (const auto& cpu : processors(root)) {
        const auto path = std::format("sys/devices/system/cpu/{}/cpufreq/scaling_cur_freq", cpu);
        if (const auto frequency = read_number(root, path)) {
            facts.number(cpu, "frequency", *frequency * kHertzPerKilohertz, FactUnit::Hertz);
        }
    }
}

void read_load(const SystemRoot& root, FactList& facts) {
    parse_loadavg(root.read("proc/loadavg").value_or(""), facts);
    auto uptime = root.read_word("proc/uptime"); // "seconds since the start, idle seconds"
    uptime.resize(std::min(uptime.find(' '), uptime.size()));
    if (const auto seconds = parse_real(uptime)) {
        facts.number("", "uptime", *seconds, FactUnit::Seconds);
    }
}

void read_memory(const SystemRoot& root, FactList& facts) {
    parse_meminfo(root.read("proc/meminfo").value_or(""), facts);
}

void read_paging(const SystemRoot& root, FactList& facts) {
    parse_vmstat(root.read("proc/vmstat").value_or(""), facts);
}

void read_pressure(const SystemRoot& root, FactList& facts) {
    for (const std::string resource : {"cpu", "memory", "io", "irq"}) {
        parse_pressure(resource, root.read("proc/pressure/" + resource).value_or(""), facts);
    }
}

void read_interrupts(const SystemRoot& root, FactList& facts) {
    parse_interrupts(root.read("proc/interrupts").value_or(""), facts);
}

void read_softirqs(const SystemRoot& root, FactList& facts) {
    parse_softirqs(root.read("proc/softirqs").value_or(""), facts);
}

void read_swap(const SystemRoot& root, FactList& facts) {
    parse_swaps(root.read("proc/swaps").value_or(""), facts);
    for (const auto& device : root.list("sys/block")) {
        if (!device.starts_with("zram")) {
            continue;
        }
        // The first three of about nine numbers: what was put in, how small it became, and what it
        // really takes.
        auto numbers = root.read_word(std::format("sys/block/{}/mm_stat", device));
        const auto item = "/dev/" + device; // as in /proc/swaps, so that they are one thing
        for (const std::string_view key : {"stored", "compressed", "memory used"}) {
            numbers.erase(0, std::min(numbers.find_first_not_of(' '), numbers.size()));
            const auto end = std::min(numbers.find(' '), numbers.size());
            if (const auto bytes = parse_real(std::string_view{numbers}.substr(0, end))) {
                facts.number(item, key, *bytes, FactUnit::Bytes);
            }
            numbers.erase(0, end);
        }
        facts.text(item, "algorithm",
                   chosen_word(root.read_word(std::format("sys/block/{}/comp_algorithm", device))));
    }
}

void read_disk_traffic(const SystemRoot& root, FactList& facts) {
    // Whole devices only: what reaches a partition reaches its disk as well.
    for (const auto& device : root.list("sys/block")) {
        const auto path = std::format("sys/block/{}", device);
        if (!filled_sectors(root, path)) {
            continue; // the kernel still counts what a loop device did before it was let go
        }
        parse_disk_traffic(device, root.read(path + "/stat").value_or(""), facts);
    }
}

void read_run_queues(const SystemRoot& root, FactList& facts) {
    parse_schedstat(root.read("proc/schedstat").value_or(""), facts);
}

/// The energy that the processor used, from its own meters (RAPL, on Intel and AMD). Only root may
/// read them since 2020: how it changes can give away keys that a program works with (Platypus).
void read_energy(const SystemRoot& root, FactList& facts) {
    const std::string base = "sys/class/powercap";
    for (const auto& zone : root.list(base)) {
        // "intel-rapl:0" is a processor, "intel-rapl:0:0" a part of it, such as its cores.
        if (!zone.starts_with("intel-rapl:")) {
            continue;
        }
        const auto path = std::format("{}/{}", base, zone);
        auto item = root.read_word(path + "/name");
        if (const auto last = zone.rfind(':'); last != zone.find(':')) {
            item = std::format(
                "{} {}", root.read_word(std::format("{}/{}/name", base, zone.substr(0, last))),
                item);
        }
        const auto energy = root.read(path + "/energy_uj");
        const auto text = energy.value_or("");
        if (const auto used = parse_real(std::string_view{text}.substr(0, text.find('\n')))) {
            facts.counter(item, "energy", *used / kMicro, FactUnit::Joules);
        } else if (!energy && energy.error() == std::errc::permission_denied) {
            facts.text(item, "energy", "readable only by root");
        }
    }
}

double page_size() {
    static const auto size = static_cast<double>(::sysconf(_SC_PAGESIZE));
    return size;
}

void read_free_blocks(const SystemRoot& root, FactList& facts) {
    parse_buddyinfo(root.read("proc/buddyinfo").value_or(""), page_size(), facts);
}

void read_slab_caches(const SystemRoot& root, FactList& facts) {
    const auto text = root.read("proc/slabinfo");
    if (!text && text.error() == std::errc::permission_denied) {
        facts.text("", "largest caches", "readable only by root");
    }
    parse_slabinfo(text.value_or(""), page_size(), facts);
}

/// The caches of a processor, and who shares those that not only its own core uses.
void read_caches(const SystemRoot& root, const std::string& cpu, const std::string& path,
                 FactList& facts) {
    const auto core = root.read_word(path + "/topology/thread_siblings_list");
    for (const auto& index : root.list(path + "/cache")) {
        const auto cache = std::format("{}/cache/{}/", path, index);
        const auto size = parse_cache_size(root.read_word(cache + "size"));
        if (!size) {
            continue; // "uevent"
        }
        const auto type = root.read_word(cache + "type");
        const auto name = std::format("L{}{} cache", root.read_word(cache + "level"),
                                      type == "Data"          ? " data"
                                      : type == "Instruction" ? " instruction"
                                                              : "");
        facts.number(cpu, name, *size, FactUnit::Bytes);
        if (const auto shared = root.read_word(cache + "shared_cpu_list"); shared != core) {
            facts.text(cpu, name + " shared by", shared);
        }
    }
}

/// How the processors are built, and how they save power.
void read_processors(const SystemRoot& root, FactList& facts) {
    const std::string base = "sys/devices/system/cpu/";
    facts.text("", "online", root.read_word(base + "online"));
    facts.text("", "frequency driver", root.read_word(base + "cpu0/cpufreq/scaling_driver"));
    facts.text("", "governor", root.read_word(base + "cpu0/cpufreq/scaling_governor"));
    facts.text("", "idle driver", root.read_word(base + "cpuidle/current_driver"));
    // sched_ext: an eBPF program can take the place of the kernel's scheduler.
    if (const auto state = root.read_word("sys/kernel/sched_ext/state"); !state.empty()) {
        facts.text("", "scheduler",
                   state == "enabled" ? "eBPF: " + root.read_word("sys/kernel/sched_ext/root/ops")
                                      : "the kernel's own");
    }
    for (const auto& cpu : processors(root)) {
        const auto path = base + cpu;
        const std::array numbers{
            std::pair{"package", "/topology/physical_package_id"},
            std::pair{"core", "/topology/core_id"},
            std::pair{"capacity", "/cpu_capacity"}, // smaller for efficiency cores
        };
        for (const auto& [key, file] : numbers) {
            if (const auto number = read_number(root, path + file)) {
                facts.number(cpu, key, *number);
            }
        }
        facts.text(cpu, "shares a core with",
                   root.read_word(path + "/topology/thread_siblings_list"));
        if (const auto most = read_number(root, path + "/cpufreq/cpuinfo_max_freq")) {
            facts.number(cpu, "highest frequency", *most * kHertzPerKilohertz, FactUnit::Hertz);
        }
        read_caches(root, cpu, path, facts);
        for (const auto& state : root.list(path + "/cpuidle")) {
            const auto name = root.read_word(std::format("{}/cpuidle/{}/name", path, state));
            const auto time =
                read_number(root, std::format("{}/cpuidle/{}/time", path, state), kMicro);
            if (!name.empty() && time) {
                facts.counter(cpu, "asleep in " + name, *time, FactUnit::Seconds);
            }
        }
    }
}

/// What a file of hwmon measures, by the beginning of its name
/// (Documentation/hwmon/sysfs-interface).
struct Measure {
    std::string_view prefix;
    std::string_view key;
    double parts;
    FactUnit unit;
};
constexpr auto kMeasures = std::to_array<Measure>({
    {.prefix = "temp", .key = "temperature", .parts = kMilli, .unit = FactUnit::Celsius},
    {.prefix = "fan", .key = "speed", .parts = 1, .unit = FactUnit::Rpm},
    {.prefix = "in", .key = "voltage", .parts = kMilli, .unit = FactUnit::Volts},
    {.prefix = "curr", .key = "current", .parts = kMilli, .unit = FactUnit::Amperes},
    {.prefix = "power", .key = "power", .parts = kMicro, .unit = FactUnit::Watts},
    {.prefix = "freq", .key = "frequency", .parts = 1, .unit = FactUnit::Hertz},
});

void read_sensors(const SystemRoot& root, FactList& facts) {
    std::map<std::string, int> seen;
    for (const auto& chip : root.list("sys/class/hwmon")) {
        const auto path = std::format("sys/class/hwmon/{}/", chip);
        auto name = root.read_word(path + "name");
        // Two memory modules have the same chip.
        if (const int number = ++seen[name]; number > 1) {
            name += std::format(" #{}", number);
        }
        for (const auto& file : root.list(path)) {
            constexpr std::string_view kSuffix = "_input";
            const auto measure = std::ranges::find_if(
                kMeasures, [&](const Measure& m) { return file.starts_with(m.prefix); });
            if (!file.ends_with(kSuffix) || measure == kMeasures.end()) {
                continue;
            }
            const auto sensor = file.substr(0, file.size() - kSuffix.size()); // "temp1"
            // Some are listed but have nothing to say, like the second fan of a laptop with one.
            const auto value = read_number(root, path + file, measure->parts);
            if (!value) {
                continue;
            }
            const auto label = root.read_word(std::format("{}{}_label", path, sensor));
            const auto item = std::format("{} {}", name, label.empty() ? sensor : label);
            facts.number(item, measure->key, *value, measure->unit);
            if (const auto limit =
                    read_number(root, std::format("{}{}_crit", path, sensor), measure->parts)) {
                facts.number(item, "critical", *limit, measure->unit);
            }
        }
    }
}

/// What each input device is. Which processes read it is in their activity (Activity.inputs).
void read_input_devices(const SystemRoot& root, FactList& facts) {
    for (const auto& device : root.list("sys/class/input")) {
        if (!device.starts_with("event")) {
            continue; // the same devices once more, under older names (mouse0, js0) or as a whole
        }
        const auto base = std::format("sys/class/input/{}/", device);
        // The name comes from the device itself: a USB stick can call itself a keyboard.
        facts.text(device, "name", root.read_word(base + "device/name"));
        const auto udev = root.read(std::format("run/udev/data/c{}", root.read_word(base + "dev")));
        if (const auto kind = parse_input_kind(udev.value_or("")); !kind.empty()) {
            facts.text(device, "kind", kind);
        }
    }
}

void read_cameras_and_microphones(const SystemRoot& root, FactList& facts) {
    for (const auto& device : root.list("sys/class/video4linux")) {
        const auto base = std::format("sys/class/video4linux/{}/", device);
        // A camera has more than one device: the first gives pictures, the others tell about them.
        if (device.starts_with("video") && root.read_word(base + "index") == "0") {
            facts.text(device, "kind", "camera");
            facts.text(device, "name", root.read_word(base + "name"));
        }
    }
    parse_microphones(root.read("proc/asound/pcm").value_or(""), facts);
}

void read_power(const SystemRoot& root, FactList& facts) {
    struct Field {
        std::string_view name;
        std::string_view key;
        double parts;
        FactUnit unit;
    };
    // Serial number, model and manufacturer are left out: they identify the machine and say nothing
    // about its state.
    static constexpr auto kNumbers = std::to_array<Field>({
        {.name = "ONLINE", .key = "online", .parts = 1, .unit = FactUnit::None},
        {.name = "CAPACITY", .key = "charge", .parts = 1, .unit = FactUnit::Percent},
        {.name = "ENERGY_NOW", .key = "energy", .parts = kMicro, .unit = FactUnit::WattHours},
        {.name = "ENERGY_FULL",
         .key = "energy when full",
         .parts = kMicro,
         .unit = FactUnit::WattHours},
        {.name = "ENERGY_FULL_DESIGN",
         .key = "energy when new",
         .parts = kMicro,
         .unit = FactUnit::WattHours},
        {.name = "POWER_NOW", .key = "power", .parts = kMicro, .unit = FactUnit::Watts},
        {.name = "VOLTAGE_NOW", .key = "voltage", .parts = kMicro, .unit = FactUnit::Volts},
        {.name = "CURRENT_NOW", .key = "current", .parts = kMicro, .unit = FactUnit::Amperes},
        {.name = "CYCLE_COUNT", .key = "charge cycles", .parts = 1, .unit = FactUnit::None},
    });
    for (const auto& supply : root.list("sys/class/power_supply")) {
        const auto text =
            root.read(std::format("sys/class/power_supply/{}/uevent", supply)).value_or("");
        facts.text(supply, "type", value_of(text, "POWER_SUPPLY_TYPE"));
        facts.text(supply, "status", value_of(text, "POWER_SUPPLY_STATUS"));
        for (const Field& field : kNumbers) {
            const auto number =
                parse_real(value_of(text, std::format("POWER_SUPPLY_{}", field.name)));
            if (number) {
                facts.number(supply, field.key, *number / field.parts, field.unit);
            }
        }
    }
}

} // namespace

std::span<const FactReader> vital_facts() noexcept {
    static constexpr std::array kReaders{
        FactReader{.group = "cpu", .read = read_cpu},
        FactReader{.group = "load", .read = read_load},
        FactReader{.group = "memory", .read = read_memory},
        FactReader{.group = "paging", .read = read_paging},
        FactReader{.group = "pressure", .read = read_pressure},
        FactReader{.group = "interrupts", .read = read_interrupts},
        FactReader{.group = "softirqs", .read = read_softirqs},
        FactReader{.group = "swap", .read = read_swap},
        FactReader{.group = "gpus", .read = read_gpus},
        FactReader{.group = "run queues", .read = read_run_queues},
        FactReader{.group = "energy", .read = read_energy},
        FactReader{.group = "disk traffic", .read = read_disk_traffic},
    };
    return kReaders;
}

std::span<const FactReader> group_facts() noexcept {
    static constexpr std::array kReaders{
        FactReader{.group = "control groups", .read = read_control_groups}};
    return kReaders;
}

std::span<const FactReader> slow_facts() noexcept {
    static constexpr std::array kReaders{
        FactReader{.group = "kernel", .read = read_kernel},
        FactReader{.group = "kernel config", .read = read_kernel_config},
        FactReader{.group = "livepatches", .read = read_livepatches},
        FactReader{.group = "security", .read = read_security},
        FactReader{.group = "security modules", .read = read_security_modules},
        FactReader{.group = "vulnerabilities", .read = read_vulnerabilities},
        FactReader{.group = "modules", .read = read_modules},
        FactReader{.group = "images", .read = read_images},
        FactReader{.group = "boot entries", .read = read_boot_entries},
        FactReader{.group = "kernel crashes", .read = read_kernel_crashes},
        FactReader{.group = "processors", .read = read_processors},
        FactReader{.group = "power", .read = read_power},
        FactReader{.group = "free blocks", .read = read_free_blocks},
        FactReader{.group = "slab caches", .read = read_slab_caches},
        FactReader{.group = "firmware", .read = read_firmware},
        FactReader{.group = "users", .read = read_users},
        FactReader{.group = "groups", .read = read_groups},
        FactReader{.group = "sudo", .read = read_sudo},
        FactReader{.group = "clock", .read = read_clock},
        FactReader{.group = "scheduled jobs", .read = read_scheduled_jobs},
        FactReader{.group = "file locks", .read = read_file_locks},
        FactReader{.group = "containers", .read = read_containers},
        FactReader{.group = "flatpak apps", .read = read_flatpak_apps},
        FactReader{.group = "Wi-Fi", .read = read_wifi},
        FactReader{.group = "sensors",
                   .read = read_sensors}, // last, because some take seconds to answer
    };
    return kReaders;
}

std::span<const FactReader> device_facts() noexcept {
    static constexpr std::array kReaders{
        FactReader{.group = "input devices", .read = read_input_devices},
        FactReader{.group = "cameras and microphones", .read = read_cameras_and_microphones},
        FactReader{.group = "pci devices", .read = read_pci_devices},
        FactReader{.group = "usb devices", .read = read_usb_devices},
        FactReader{.group = "block devices", .read = read_block_devices},
    };
    return kReaders;
}

proto::Facts read_facts(const SystemRoot& root, const FactReader& reader) {
    const auto now = std::chrono::steady_clock::now().time_since_epoch();
    FactList facts;
    reader.read(root, facts);
    return {.name = std::string{reader.group},
            .read_ns = static_cast<std::uint64_t>(
                std::chrono::duration_cast<std::chrono::nanoseconds>(now).count()),
            .entries = std::move(facts).take()};
}

void follow_facts(const SystemRoot& root, std::span<const FactReader> readers,
                  std::chrono::milliseconds interval, const std::function<void(model::Batch)>& sink,
                  const std::stop_token& stop) {
    repeat(interval, stop, [&] {
        for (const FactReader& reader : readers) {
            model::Batch batch;
            batch.facts.push_back(read_facts(root, reader));
            sink(std::move(batch));
            if (stop.stop_requested()) {
                return;
            }
        }
    });
}

} // namespace procpolis::sources
