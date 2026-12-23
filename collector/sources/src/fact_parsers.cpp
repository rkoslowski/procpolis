#include <procpolis/sources/fact_parsers.hpp>

#include "text.hpp"

#include <procpolis/common/parse.hpp>

#include <sys/timex.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <format>
#include <functional>
#include <iterator>
#include <optional>
#include <ranges>
#include <system_error>
#include <utility>

namespace procpolis::sources {

namespace {

constexpr std::size_t kMaxText = 4096;
constexpr double kBytesPerKib = 1024;
constexpr double kMicrosPerSecond = 1e6;

/// A row of /proc/interrupts or /proc/softirqs: "name: count count … rest".
struct Row {
    std::string_view name;
    std::vector<double> counts;
    /// What stands behind the counts.
    std::string_view rest;

    [[nodiscard]] double sum() const { return std::ranges::fold_left(counts, 0.0, std::plus{}); }
};

Row take_row(std::string_view line, std::size_t columns) {
    Row row{.name = trim(take_until(line, ":")), .counts = {}, .rest = {}};
    while (row.counts.size() < columns) {
        auto ahead = line;
        const auto count = to_number(take_word(ahead));
        if (!count) {
            break;
        }
        row.counts.push_back(*count);
        line = ahead;
    }
    row.rest = trim(line);
    return row;
}

/// The processors in the header "  CPU0  CPU1 …" as "cpu0", "cpu1". Some can be switched off, so
/// their numbers may have gaps.
std::vector<std::string> take_processors(std::string_view& text) {
    auto header = take_until(text, "\n");
    std::vector<std::string> names;
    for (auto word = take_word(header); !word.empty(); word = take_word(header)) {
        if (word.starts_with("CPU")) {
            names.push_back(std::format("cpu{}", word.substr(3)));
        }
    }
    return names;
}

} // namespace

void FactList::number(std::string_view item, std::string_view key, double value,
                      proto::FactUnit unit) {
    entries_.push_back({.item = std::string{item},
                        .key = std::string{key},
                        .number = value,
                        .text = {},
                        .unit = unit,
                        .counter = false});
}

void FactList::counter(std::string_view item, std::string_view key, double value,
                       proto::FactUnit unit) {
    number(item, key, value, unit);
    entries_.back().counter = true;
}

void FactList::text(std::string_view item, std::string_view key, std::string_view value) {
    if (value.empty()) {
        return;
    }
    number(item, key, 0);
    entries_.back().text = value.substr(0, kMaxText);
}

void parse_meminfo(std::string_view text, FactList& facts) {
    each_line(text, [&](std::string_view line) {
        const auto key = take_until(line, ":");
        const auto value = to_number(take_word(line));
        if (!value) {
            return;
        }
        // "kB" in this file has always meant KiB. Without it, the number is a count of pages.
        if (take_word(line) == "kB") {
            facts.number("", key, *value * kBytesPerKib, proto::FactUnit::Bytes);
        } else {
            facts.number("", key, *value);
        }
    });
}

void parse_vmstat(std::string_view text, FactList& facts) {
    // clang-format off
    static constexpr auto kKeys = std::to_array<std::string_view>({
        "pgpgin", "pgpgout",                  // read from and written to disks, in KiB
        "pswpin", "pswpout",                  // pages that came from swap and went there
        "pgfault", "pgmajfault",              // pages a program missed; major: had to come from a disk
        "pgscan_kswapd", "pgscan_direct",     // looked at for something to free; direct: by a program that had to wait
        "pgsteal_kswapd", "pgsteal_direct",   // freed
        "workingset_refault_anon", "workingset_refault_file", // freed too early
        "oom_kill", "compact_stall", "thp_fault_alloc", "thp_fault_fallback", "thp_collapse_alloc"});
    // clang-format on
    each_line(text, [&](std::string_view line) {
        const auto key = take_word(line);
        const auto value = to_number(take_word(line));
        if (value && std::ranges::contains(kKeys, key)) {
            facts.counter("", key, *value);
        }
    });
}

void parse_stat(std::string_view text, double ticks_per_second, FactList& facts) {
    static constexpr auto kTimes = std::to_array<std::string_view>(
        {"user", "nice", "system", "idle", "iowait", "irq", "softirq", "steal"});
    each_line(text, [&](std::string_view line) {
        const auto name = take_word(line);
        if (name.starts_with("cpu")) {
            // The line "cpu" is the sum of the others, so it belongs to no item.
            const auto item = name == "cpu" ? std::string_view{} : name;
            for (const auto key : kTimes) {
                if (const auto ticks = to_number(take_word(line))) {
                    facts.counter(item, key, *ticks / ticks_per_second, proto::FactUnit::Seconds);
                }
            }
            return;
        }
        const auto value = to_number(take_word(line));
        if (!value) {
            return;
        }
        if (name == "ctxt") {
            facts.counter("", "context switches", *value);
        } else if (name == "processes") {
            facts.counter("", "forks", *value);
        } else if (name == "intr") {
            facts.counter("", "interrupts", *value); // the first number is the sum
        } else if (name == "procs_running") {
            facts.number("", "running", *value);
        } else if (name == "procs_blocked") {
            facts.number("", "waiting for a disk", *value);
        }
    });
}

void parse_loadavg(std::string_view text, FactList& facts) {
    for (const std::string_view key : {"load 1 min", "load 5 min", "load 15 min"}) {
        if (const auto load = parse_real(take_word(text))) {
            facts.number("", key, *load);
        }
    }
    auto tasks = take_word(text); // "running/total"
    take_until(tasks, "/");
    if (const auto total = to_number(tasks)) {
        facts.number("", "threads", *total);
    }
}

void parse_pressure(std::string_view resource, std::string_view text, FactList& facts) {
    each_line(text, [&](std::string_view line) {
        const auto kind = take_word(line); // "some" tasks waited, or the "full" set of them
        for (auto word = take_word(line); !word.empty(); word = take_word(line)) {
            const auto key = std::format("{} {}", kind, take_until(word, "="));
            const auto value = parse_real(word);
            if (!value) {
                continue;
            }
            if (key.ends_with("total")) {
                facts.counter(resource, key, *value / kMicrosPerSecond, proto::FactUnit::Seconds);
            } else {
                facts.number(resource, key, *value, proto::FactUnit::Percent);
            }
        }
    });
}

void parse_group_time(std::string_view group, std::string_view text, FactList& facts) {
    each_line(text, [&](std::string_view line) {
        if (take_word(line) == "usage_usec") {
            if (const auto micros = to_number(take_word(line))) {
                facts.counter(group, "processor time", *micros / kMicrosPerSecond,
                              proto::FactUnit::Seconds);
            }
        }
    });
}

void parse_group_processors(std::string_view group, std::string_view text, FactList& facts) {
    auto rest = trim(text);
    const auto time = to_number(take_word(rest)); // or "max"
    const auto period = to_number(take_word(rest));
    if (time && period && *period > 0) {
        facts.number(group, "processor limit", *time / *period);
    }
}

void parse_group_disks(std::string_view group, std::string_view text,
                       const std::function<bool(std::string_view)>& counts, FactList& facts) {
    double read = 0;
    double written = 0;
    bool found = false;
    each_line(text, [&](std::string_view line) {
        const auto device = take_word(line);
        if (device.empty() || !counts(device)) {
            return;
        }
        for (auto word = take_word(line); !word.empty(); word = take_word(line)) {
            const auto key = take_until(word, "=");
            const auto bytes = to_number(word).value_or(0);
            read += key == "rbytes" ? bytes : 0;
            written += key == "wbytes" ? bytes : 0;
        }
        found = true;
    });
    if (found) {
        facts.counter(group, "read", read, proto::FactUnit::Bytes);
        facts.counter(group, "written", written, proto::FactUnit::Bytes);
    }
}

void parse_group_waiting(std::string_view group, std::string_view resource, std::string_view text,
                         FactList& facts) {
    constexpr std::string_view kStart = "some avg10=";
    if (text.starts_with(kStart)) {
        auto rest = text.substr(kStart.size());
        if (const auto share = parse_real(take_word(rest))) {
            facts.number(group, std::format("waiting for {}", resource), *share,
                         proto::FactUnit::Percent);
        }
    }
}

void parse_group_number(std::string_view group, std::string_view key, std::string_view text,
                        FactList& facts, proto::FactUnit unit) {
    if (const auto value = to_number(trim(text))) {
        facts.number(group, key, *value, unit);
    }
}

void parse_interrupts(std::string_view text, FactList& facts) {
    const auto processors = take_processors(text);
    std::vector<double> sums(processors.size());
    each_line(text, [&](std::string_view line) {
        const Row row = take_row(line, processors.size());
        for (const auto& [sum, count] : std::views::zip(sums, row.counts)) {
            sum += count;
        }
        const double total = row.sum();
        if (total == 0) {
            return; // most sources never ring
        }
        facts.counter(row.name, "count", total);
        auto rest = row.rest;
        if (!common::parse_decimal<std::uint32_t>(row.name)) {
            facts.text(row.name, "device", rest); // "LOC: … Local timer interrupts"
            return;
        }
        // "1: … IR-IO-APIC 1-edge i8042": the chip, how the line works, who listens.
        take_word(rest);
        take_word(rest);
        facts.text(row.name, "device", trim(rest));
    });
    for (const auto& [name, sum] : std::views::zip(processors, sums)) {
        facts.counter(name, "interrupts", sum);
    }
}

void parse_softirqs(std::string_view text, FactList& facts) {
    const auto processors = take_processors(text);
    each_line(text, [&](std::string_view line) {
        const Row row = take_row(line, processors.size());
        if (!row.counts.empty()) {
            facts.counter(row.name, "count", row.sum());
        }
    });
}

void parse_swaps(std::string_view text, FactList& facts) {
    take_until(text, "\n"); // the header
    each_line(text, [&](std::string_view line) {
        const auto name = unescape(take_word(line));
        const auto type = take_word(line);
        const auto size = to_number(take_word(line));
        const auto used = to_number(take_word(line));
        if (!size || !used) {
            return;
        }
        facts.text(name, "type", type);
        facts.number(name, "size", *size * kBytesPerKib, proto::FactUnit::Bytes);
        facts.number(name, "used", *used * kBytesPerKib, proto::FactUnit::Bytes);
        if (const auto priority = parse_real(take_word(line))) { // negative unless someone chose it
            facts.number(name, "priority", *priority);
        }
    });
}

void parse_buddyinfo(std::string_view text, double page_size, FactList& facts) {
    constexpr std::size_t kMaxOrders = 32; // the kernel has 11
    std::vector<double> free;
    each_line(text, [&](std::string_view line) {
        take_until(line, ","); // "Node 0"
        if (take_word(line) != "zone") {
            return;
        }
        take_word(line);
        for (std::size_t order = 0; order < kMaxOrders; ++order) {
            const auto count = to_number(take_word(line));
            if (!count) {
                return;
            }
            free.resize(std::max(free.size(), order + 1));
            free[order] += *count;
        }
    });
    for (double size = page_size / kBytesPerKib; const double count : free) {
        facts.number("", std::format("free blocks of {} KiB", size), count);
        size *= 2;
    }
}

void parse_slabinfo(std::string_view text, double page_size, FactList& facts) {
    struct Cache {
        std::string_view name;
        double objects;
        double memory;
    };
    std::vector<Cache> caches;
    each_line(text, [&](std::string_view line) {
        // "dentry  5000 5200 192 21 1 : tunables 0 0 0 : slabdata 247 247 0"
        const auto name = take_word(line);
        const auto active = to_number(take_word(line));
        take_word(line); // all objects, the size of one, and how many fit into a slab
        take_word(line);
        take_word(line);
        const auto pages = to_number(take_word(line));
        const auto data = line.find("slabdata");
        if (!active || !pages || data == std::string_view::npos) {
            return; // the two lines of the header
        }
        line.remove_prefix(data);
        take_word(line);
        take_word(line); // slabs in use
        if (const auto slabs = to_number(take_word(line)); slabs.value_or(0) > 0) {
            caches.push_back(
                {.name = name, .objects = *active, .memory = *slabs * *pages * page_size});
        }
    });
    constexpr std::size_t kMost = 10;
    std::ranges::stable_sort(caches, std::ranges::greater{}, &Cache::memory);
    for (const Cache& cache : caches | std::views::take(kMost)) {
        facts.number(cache.name, "memory", cache.memory, proto::FactUnit::Bytes);
        facts.number(cache.name, "objects", cache.objects);
    }
}

void parse_schedstat(std::string_view text, FactList& facts) {
    each_line(text, [&](std::string_view line) {
        const auto name = take_word(line);
        if (!name.starts_with("cpu")) {
            return;
        }
        constexpr int kBefore = 7; // counts of calls, and the time that programs ran
        for (int i = 0; i < kBefore; ++i) {
            take_word(line);
        }
        if (const auto waited = to_number(take_word(line))) {
            constexpr double kNanoseconds = 1e9;
            facts.counter(name, "waited for it", *waited / kNanoseconds, proto::FactUnit::Seconds);
        }
    });
}

void parse_disk_traffic(std::string_view device, std::string_view text, FactList& facts) {
    // Requests, merged ones, sectors and milliseconds for reads, then the same four for writes.
    constexpr std::size_t kRead = 2;
    constexpr std::size_t kWritten = 6;
    std::array<std::optional<double>, kWritten + 1> numbers;
    for (auto& number : numbers) {
        number = to_number(take_word(text));
    }
    const auto read = numbers[kRead];
    const auto written = numbers[kWritten];
    if (!read || !written || *read + *written <= 0) {
        return;
    }
    constexpr double kSectorBytes = 512; // whatever the disk uses
    facts.counter(device, "read", *read * kSectorBytes, proto::FactUnit::Bytes);
    facts.counter(device, "written", *written * kSectorBytes, proto::FactUnit::Bytes);
}

void parse_microphones(std::string_view text, FactList& facts) {
    each_line(text, [&](std::string_view line) {
        // "01-00: ALC257 Analog : ALC257 Analog : playback 1 : capture 1". The name can be empty.
        if (!line.contains(": capture ")) {
            return;
        }
        const auto card = common::parse_decimal<std::uint8_t>(take_until(line, "-"));
        const auto device = common::parse_decimal<std::uint8_t>(take_until(line, ":"));
        if (card && device) {
            const auto item = std::format("pcmC{}D{}c", *card, *device);
            facts.text(item, "kind", "microphone");
            facts.text(item, "name", trim(take_until(line, ":")));
        }
    });
}

std::optional<double> parse_cache_size(std::string_view text) {
    double factor = 1;
    if (text.ends_with('K') || text.ends_with('M')) {
        factor = text.ends_with('K') ? kBytesPerKib : kBytesPerKib * kBytesPerKib;
        text.remove_suffix(1);
    }
    return to_number(text).transform([&](double size) { return size * factor; });
}

void parse_modules(std::string_view text, FactList& facts) {
    each_line(text, [&](std::string_view line) {
        const auto name = take_word(line);
        const auto size = to_number(take_word(line));
        const auto users = to_number(take_word(line));
        if (!size || !users) {
            return;
        }
        facts.number(name, "size", *size, proto::FactUnit::Bytes);
        facts.number(name, "users", *users);
        auto used_by = take_word(line); // "uas,usb_storage," or "-"
        if (used_by.ends_with(',')) {
            used_by.remove_suffix(1);
        }
        facts.text(name, "used by", used_by == "-" ? std::string_view{} : used_by);
        facts.text(name, "state", take_word(line));
        take_word(line);              // the address, which is 0 without privileges
        auto taint = take_word(line); // "(OE)", only if the module taints the kernel
        if (taint.starts_with('(') && taint.ends_with(')')) {
            facts.text(name, "taint", taint.substr(1, taint.size() - 2));
        }
    });
}

std::string_view parse_input_kind(std::string_view udev) {
    // The first that applies: a keyboard has keys, too, and some mice have a keyboard part.
    static constexpr auto kKinds = std::to_array<std::pair<std::string_view, std::string_view>>({
        {"E:ID_INPUT_KEYBOARD=1", "keyboard"},
        {"E:ID_INPUT_MOUSE=1", "mouse"},
        {"E:ID_INPUT_TOUCHPAD=1", "touchpad"},
        {"E:ID_INPUT_TOUCHSCREEN=1", "touchscreen"},
        {"E:ID_INPUT_TABLET=1", "tablet"},
        {"E:ID_INPUT_JOYSTICK=1", "joystick"},
        {"E:ID_INPUT_SWITCH=1", "switch"},
        {"E:ID_INPUT_ACCELEROMETER=1", "motion sensor"},
        {"E:ID_INPUT_KEY=1", "buttons"},
        {"E:ID_INPUT=1", "other"},
    });
    std::string_view found;
    std::size_t best = kKinds.size();
    each_line(udev, [&](std::string_view line) {
        for (std::size_t i = 0; i < best; ++i) {
            if (trim(line) == kKinds[i].first) {
                best = i;
                found = kKinds[i].second;
            }
        }
    });
    return found;
}

void parse_kernel_config(std::string_view text, FactList& facts) {
    static constexpr auto kOptions = std::to_array<std::string_view>({
        "BPF_LSM",
        "CFI",
        "CFI_CLANG",
        "DEBUG_INFO_BTF",
        "FORTIFY_SOURCE",
        "HARDENED_USERCOPY",
        "HZ",
        "INIT_ON_ALLOC_DEFAULT_ON",
        "INIT_ON_FREE_DEFAULT_ON",
        "IO_URING",
        "LIVEPATCH",
        "MODULE_SIG",
        "MODULE_SIG_FORCE",
        "PREEMPT_DYNAMIC",
        "RANDOMIZE_BASE",
        "RANDOMIZE_MEMORY",
        "RUST",
        "SCHED_CLASS_EXT",
        "SECURITY_LANDLOCK",
        "SECURITY_LOCKDOWN_LSM",
        "SECURITY_SELINUX",
        "SLAB_FREELIST_HARDENED",
        "SLAB_FREELIST_RANDOM",
        "STACKPROTECTOR_STRONG",
        "STRICT_KERNEL_RWX",
        "STRICT_MODULE_RWX",
        "VMAP_STACK",
    });
    static_assert(std::ranges::is_sorted(kOptions));
    each_line(text, [&](std::string_view line) {
        // "CONFIG_RUST=y", or "# CONFIG_RUST is not set".
        const bool is_off = line.starts_with("# ") && line.ends_with(" is not set");
        if (is_off) {
            line.remove_prefix(2);
        }
        constexpr std::string_view kPrefix = "CONFIG_";
        if (!line.starts_with(kPrefix)) {
            return;
        }
        line.remove_prefix(kPrefix.size());
        const auto option = take_until(line, is_off ? " " : "=");
        if (std::ranges::binary_search(kOptions, option)) {
            facts.text(option, "value", is_off ? "n" : line);
        }
    });
}

std::optional<double> parse_real(std::string_view text) {
    double value{};
    const char* const first = text.data();
    const char* const last = std::next(first, std::ssize(text));
    const auto [end, error] = std::from_chars(first, last, value, std::chars_format::fixed);
    // from_chars takes "inf" and "nan" for numbers.
    if (error != std::errc{} || end != last || !std::isfinite(value)) {
        return std::nullopt;
    }
    return value;
}

std::string_view chosen_word(std::string_view text) {
    const auto open = text.find('[');
    const auto close = text.find(']', std::min(open, text.size()));
    if (close == std::string_view::npos) {
        return trim(text);
    }
    return text.substr(open + 1, close - open - 1);
}

std::string_view value_of(std::string_view text, std::string_view key, char separator) {
    std::string_view found;
    each_line(text, [&](std::string_view line) {
        if (found.empty() && line.size() > key.size() && line.starts_with(key) &&
            line[key.size()] == separator) {
            found = trim(line.substr(key.size() + 1));
        }
    });
    if (found.size() >= 2 && (found.front() == '"' || found.front() == '\'') &&
        found.back() == found.front()) {
        found = found.substr(1, found.size() - 2);
    }
    return found;
}

std::string_view kernel_parameter(std::string_view cmdline, std::string_view name) {
    cmdline = trim(cmdline);
    for (auto word = take_word(cmdline); !word.empty(); word = take_word(cmdline)) {
        if (word.size() > name.size() && word.starts_with(name) && word[name.size()] == '=') {
            return word.substr(name.size() + 1);
        }
    }
    return {};
}

std::optional<FileLock> parse_lock(std::string_view line) {
    // "3: POSIX  ADVISORY  WRITE 4711 00:24:104560 0 EOF". Who waits has "->" after the number.
    (void)take_word(line);
    FileLock lock;
    lock.kind = take_word(line);
    if (lock.kind == "->") {
        lock.waits = true;
        lock.kind = take_word(line);
    }
    (void)take_word(line); // ADVISORY, or whether a lease is being taken back
    const auto access = take_word(line);
    lock.writes = access == "WRITE";
    const auto pid = take_word(line);
    lock.pid = common::parse_decimal<std::uint32_t>(pid);
    const auto file = take_word(line);
    const auto colon = file.rfind(':');
    if (file.find(':') == colon || (!lock.pid && pid != "-1") ||
        (!lock.writes && access != "READ")) {
        return std::nullopt;
    }
    const auto inode = common::parse_decimal<std::uint64_t>(file.substr(colon + 1));
    if (!inode) {
        return std::nullopt;
    }
    lock.device = file.substr(0, colon);
    lock.inode = *inode;
    return lock;
}

void parse_group_cpuset(std::string_view group, std::string_view text, std::string_view all,
                        FactList& facts) {
    const auto may = trim(text);
    if (!may.empty() && may != trim(all)) {
        facts.text(group, "may use processors", may);
    }
}

void parse_group_frozen(std::string_view group, std::string_view text, FactList& facts) {
    if (value_of(text, "frozen", ' ') == "1") {
        facts.text(group, "frozen", "yes");
    }
}

void parse_clock(int state, const ::timex& clock, FactList& facts) {
    constexpr std::string_view kItem = "system clock";
    // TIME_ERROR comes with STA_UNSYNC: nobody has told the kernel the time for a while.
    const bool synchronized = state != TIME_ERROR && (clock.status & STA_UNSYNC) == 0;
    facts.text(kItem, "synchronized", synchronized ? "yes" : "no");
    const double unit = (clock.status & STA_NANO) != 0 ? 1e-9 : 1e-6;
    facts.number(kItem, "offset", static_cast<double>(clock.offset) * unit,
                 proto::FactUnit::Seconds);
    facts.number(kItem, "estimated error", static_cast<double>(clock.esterror) * 1e-6,
                 proto::FactUnit::Seconds);
    facts.number(kItem, "maximum error", static_cast<double>(clock.maxerror) * 1e-6,
                 proto::FactUnit::Seconds);
}

std::string_view udev_property(std::string_view udev, std::string_view key) {
    std::string_view found;
    each_line(udev, [&](std::string_view line) {
        if (found.empty() && line.starts_with("E:") && line.substr(2).starts_with(key) &&
            line.substr(2 + key.size()).starts_with('=')) {
            found = trim(line.substr(3 + key.size()));
        }
    });
    return found;
}

std::string_view usb_class_name(std::string_view code) {
    static constexpr auto kClasses = std::to_array<std::pair<std::string_view, std::string_view>>({
        {"01", "sound"},
        {"02", "communication"},
        {"03", "input"},
        {"05", "physical"},
        {"06", "camera for pictures"},
        {"07", "printer"},
        {"08", "storage"},
        {"09", "hub"},
        {"0a", "communication data"},
        {"0b", "smart card"},
        {"0d", "content security"},
        {"0e", "video"},
        {"0f", "health"},
        {"10", "audio and video"},
        {"11", "billboard"},
        {"12", "USB-C bridge"},
        {"dc", "diagnostics"},
        {"e0", "wireless"},
        {"ef", "miscellaneous"},
        {"fe", "special purpose"},
    });
    const auto lower = trim(code);
    for (const auto& [number, name] : kClasses) {
        if (lower.size() == 2 && std::ranges::equal(lower, number, [](char a, char b) {
                return std::tolower(static_cast<unsigned char>(a)) == b;
            })) {
            return name;
        }
    }
    return {};
}

std::string pstore_reason(std::string_view record) {
    // The header that kmsg_dump writes: "%s#%d Part%u", the reason from kmsg_dump_reason_str().
    const auto line = record.substr(0, record.find('\n'));
    const auto hash = line.find('#');
    if (hash == std::string_view::npos || hash == 0) {
        return {};
    }
    auto rest = line.substr(hash + 1);
    const auto digits = rest.find_first_not_of("0123456789");
    if (digits == 0 || digits == std::string_view::npos) {
        return {};
    }
    rest.remove_prefix(digits);
    if (!rest.starts_with(' ') || trim(rest) != "Part1") {
        return {};
    }
    const auto reason = line.substr(0, hash);
    for (const auto known : {"Panic", "Oops", "Emergency", "Shutdown"}) {
        if (reason == known) {
            std::string lower{reason};
            std::ranges::transform(lower, lower.begin(), [](unsigned char c) {
                return static_cast<char>(std::tolower(c));
            });
            return lower;
        }
    }
    return "unknown";
}

std::string block_kind(std::string_view name, bool partition, std::string_view mapper_uuid,
                       std::string_view raid_level) {
    if (partition) {
        return "partition";
    }
    if (mapper_uuid.starts_with("CRYPT-")) {
        // "CRYPT-LUKS2-<uuid>-<name>"; "CRYPT-PLAIN-<name>" has no format worth naming.
        auto format = mapper_uuid.substr(6);
        format = format.substr(0, format.find('-'));
        return format.starts_with("LUKS") ? std::format("encrypted ({})", format) : "encrypted";
    }
    if (mapper_uuid.starts_with("LVM-")) {
        return "logical volume";
    }
    if (name.starts_with("dm-")) {
        return "mapped";
    }
    if (name.starts_with("md")) {
        return raid_level.empty() ? "RAID" : std::format("RAID ({})", raid_level);
    }
    if (name.starts_with("zram")) {
        return "compressed memory";
    }
    if (name.starts_with("loop")) {
        return "loop";
    }
    return "disk";
}

std::vector<Subvolume> mount_subvolumes(std::string_view mountinfo) {
    std::vector<Subvolume> found;
    each_line(mountinfo, [&](std::string_view line) {
        // Spaces inside a field are escaped as \040, so " - " can only be the separator before the
        // filesystem's part: "- btrfs /dev/nvme0n1p3 rw,ssd,subvol=/home".
        const auto dash = line.find(" - ");
        if (dash == std::string_view::npos) {
            return;
        }
        auto rest = line.substr(dash + 3);
        if (take_until(rest, " ") != "btrfs") {
            return;
        }
        Subvolume subvolume{.source = unescape(take_until(rest, " ")), .name = {}};
        while (!rest.empty()) {
            const auto option = take_until(rest, ",");
            if (option.starts_with("subvol=")) {
                subvolume.name = unescape(option.substr(7));
            }
        }
        if (!subvolume.source.empty() && !subvolume.name.empty() &&
            !std::ranges::contains(found, subvolume)) {
            found.push_back(std::move(subvolume));
        }
    });
    return found;
}

std::optional<double> current_clock(std::string_view levels) {
    std::optional<double> found;
    each_line(levels, [&](std::string_view line) {
        take_until(line, ":");
        auto value = trim(line);
        if (!value.ends_with('*')) {
            return;
        }
        value.remove_suffix(1); // the star
        value = trim(value);
        constexpr double kMega = 1e6;
        for (const auto unit : {"Mhz", "MHz"}) {
            if (value.ends_with(unit)) {
                value.remove_suffix(3);
                if (const auto number = common::parse_decimal<std::uint32_t>(value)) {
                    found = *number * kMega;
                }
            }
        }
    });
    return found;
}

std::size_t count_cron_jobs(std::string_view crontab) {
    std::size_t jobs = 0;
    while (!crontab.empty()) {
        const auto line = trim(take_until(crontab, "\n"));
        const auto first = line.substr(0, line.find_first_of(kSpace));
        if (!line.empty() && !line.starts_with('#') && !first.contains('=')) {
            ++jobs;
        }
    }
    return jobs;
}

} // namespace procpolis::sources
