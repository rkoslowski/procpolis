#pragma once

#include <procpolis/proto/messages.hpp>

#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

// Parsers for the text files in /proc and /sys that hold facts (ADR 0015). They only see text, so
// tests and the fuzzer can feed them anything. Lines they don't understand are skipped: a new
// kernel may add some.

namespace procpolis::sources {

/// Collects the facts of one group.
class FactList {
public:
    void number(std::string_view item, std::string_view key, double value,
                proto::FactUnit unit = proto::FactUnit::None);
    /// A number that only grows.
    void counter(std::string_view item, std::string_view key, double value,
                 proto::FactUnit unit = proto::FactUnit::None);
    /// Leaves out empty text, and cuts off what is longer than a path can be.
    void text(std::string_view item, std::string_view key, std::string_view value);

    [[nodiscard]] std::vector<proto::FactEntry> take() && { return std::move(entries_); }

private:
    std::vector<proto::FactEntry> entries_;
};

/// /proc/meminfo: every line, sizes in bytes.
void parse_meminfo(std::string_view text, FactList& facts);

/// /proc/vmstat: the counters about pages that move, out of some 200.
void parse_vmstat(std::string_view text, FactList& facts);

/// /proc/stat: how long each processor did what, and how many processes were started.
/// `ticks_per_second` is sysconf(_SC_CLK_TCK).
void parse_stat(std::string_view text, double ticks_per_second, FactList& facts);

/// /proc/loadavg.
void parse_loadavg(std::string_view text, FactList& facts);

/// One file of /proc/pressure: the share of time in which tasks had to wait for `resource`.
void parse_pressure(std::string_view resource, std::string_view text, FactList& facts);

/// /proc/interrupts: "count" for every source that has ever rung, and "interrupts" for every
/// processor.
void parse_interrupts(std::string_view text, FactList& facts);

/// /proc/softirqs, summed over all processors.
void parse_softirqs(std::string_view text, FactList& facts);

/// /proc/swaps.
void parse_swaps(std::string_view text, FactList& facts);

/// /proc/modules.
void parse_modules(std::string_view text, FactList& facts);

/// The kernel's build configuration: those options that the citadel shows.
void parse_kernel_config(std::string_view text, FactList& facts);

/// A number that may have a sign and a fraction, such as "-12.34". Never infinite, never NaN.
[[nodiscard]] std::optional<double> parse_real(std::string_view text);

/// The word in brackets, as in "[none] integrity confidentiality". All of it if there is none.
[[nodiscard]] std::string_view chosen_word(std::string_view text);

/// The value of `key` in text made of lines "key<separator>value", without quotes around it. Empty
/// if there is none. Good for os-release, .origin files, boot entries and uevent.
[[nodiscard]] std::string_view value_of(std::string_view text, std::string_view key,
                                        char separator = '=');

/// The value of a kernel parameter in /proc/cmdline. Empty if it is missing.
[[nodiscard]] std::string_view kernel_parameter(std::string_view cmdline, std::string_view name);

} // namespace procpolis::sources
