#pragma once

#include <procpolis/proto/messages.hpp>

#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

// Parsers for the text files in /proc and /sys that hold facts (ADR 0015). They only see text, so
// tests and the fuzzer can feed them anything. Lines they don't understand are skipped: a new
// kernel may add some.

struct timex; // from <sys/timex.h>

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

// Files of a control group. All of them add facts about `group`, which is its path.

/// cpu.stat: the processor time that it used.
void parse_group_time(std::string_view group, std::string_view text, FactList& facts);
/// cpu.max: how many processors it may use, unless it may use all.
void parse_group_processors(std::string_view group, std::string_view text, FactList& facts);
/// io.stat: what it read and wrote. Only devices for which `counts` is true, by their numbers.
void parse_group_disks(std::string_view group, std::string_view text,
                       const std::function<bool(std::string_view)>& counts, FactList& facts);
/// cpu.pressure and others: the share of the last ten seconds that some of it had to wait.
void parse_group_waiting(std::string_view group, std::string_view resource, std::string_view text,
                         FactList& facts);
/// cpuset.cpus.effective: the processors that the group may use, as "0-3,8", but only if those are
/// not all of them (`all`, the root group's).
void parse_group_cpuset(std::string_view group, std::string_view text, std::string_view all,
                        FactList& facts);
/// cgroup.events: "frozen yes" when the kernel holds all of the group's processes still (the
/// freezer); nothing otherwise.
void parse_group_frozen(std::string_view group, std::string_view text, FactList& facts);
/// Files with one number, or with the word "max" for no limit, which adds nothing.
void parse_group_number(std::string_view group, std::string_view key, std::string_view text,
                        FactList& facts, proto::FactUnit unit = proto::FactUnit::None);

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

/// /proc/buddyinfo: how many free blocks there are of each size, over all zones. The kernel hands
/// out memory in blocks of 1, 2, 4, … pages.
void parse_buddyinfo(std::string_view text, double page_size, FactList& facts);

/// /proc/slabinfo: the ten caches of kernel objects that take the most memory.
void parse_slabinfo(std::string_view text, double page_size, FactList& facts);

/// /proc/schedstat: how long programs that were ready to run have waited for each processor, summed
/// over all of them. So how fast it grows is how many wait, on average.
void parse_schedstat(std::string_view text, FactList& facts);

/// /sys/block/<device>/stat: how much was read from a block device and written to it since it is
/// there. Nothing for one that was never used, as most loop devices are.
void parse_disk_traffic(std::string_view device, std::string_view text, FactList& facts);

/// /proc/asound/pcm: the devices that sound can be recorded from, as pcmCxDyc.
void parse_microphones(std::string_view text, FactList& facts);

/// The size of a processor's cache in bytes, from "1024K" or "32M".
[[nodiscard]] std::optional<double> parse_cache_size(std::string_view text);

/// /proc/modules.
void parse_modules(std::string_view text, FactList& facts);

/// The kernel's build configuration: those options that the city shows.
void parse_kernel_config(std::string_view text, FactList& facts);

/// One line of /proc/locks: somebody holds a lock on a file, or waits for one.
struct FileLock {
    std::string_view kind; ///< POSIX, FLOCK, OFDLCK, LEASE, ...
    bool writes{};         ///< Nobody else may have one at the same time.
    bool waits{};
    /// Nothing for locks that belong to an open file and not to a process.
    std::optional<std::uint32_t> pid;
    std::string_view device; ///< Two hexadecimal numbers, "00:24".
    std::uint64_t inode{};
};
[[nodiscard]] std::optional<FileLock> parse_lock(std::string_view line);

/// What an input device is, from udev's database (/run/udev/data/c13:N): keyboard, mouse, … Empty
/// if udev says nothing, as in a container without it.
[[nodiscard]] std::string_view parse_input_kind(std::string_view udev);

/// A number that may have a sign and a fraction, such as "-12.34". Never infinite, never NaN.
[[nodiscard]] std::optional<double> parse_real(std::string_view text);

/// The word in brackets, as in "[none] integrity confidentiality". All of it if there is none.
[[nodiscard]] std::string_view chosen_word(std::string_view text);

/// The value of `key` in text made of lines "key<separator>value", without quotes around it. Empty
/// if there is none. Good for os-release, .origin files, boot entries and uevent.
[[nodiscard]] std::string_view value_of(std::string_view text, std::string_view key,
                                        char separator = '=');

/// What adjtimex() said about the system clock: whether it is synchronized, its offset, and the
/// error the kernel estimates and allows. `state` is what adjtimex() returned.
void parse_clock(int state, const ::timex& clock, FactList& facts);

/// The jobs in a crontab: lines that are neither empty, nor comments, nor settings (NAME=value).
[[nodiscard]] std::size_t count_cron_jobs(std::string_view crontab);

/// A property in udev's database of a device (/run/udev/data), from its line "E:KEY=value". Empty
/// if the device has none.
[[nodiscard]] std::string_view udev_property(std::string_view udev, std::string_view key);

/// What a USB class code means, from its two hex digits ("03" is input such as a keyboard). Empty
/// for codes that say nothing by themselves (00: see the interfaces; ff: the vendor's own).
[[nodiscard]] std::string_view usb_class_name(std::string_view code);

/// What a block device is: "disk", "partition", "encrypted (LUKS2)", "logical volume", "RAID
/// (raid1)", "compressed memory", "loop" or "mapped". From its kernel name, whether it has a
/// partition number, the UUID that device mapper gave it (dm/uuid, which starts with the kind of
/// target: "CRYPT-LUKS2-…", "LVM-…") and the level of a software RAID (md/level).
[[nodiscard]] std::string block_kind(std::string_view name, bool partition,
                                     std::string_view mapper_uuid, std::string_view raid_level);

/// A mounted btrfs subvolume: the device it is mounted from, and the subvolume ("/home").
struct Subvolume {
    std::string source;
    std::string name;
    bool operator==(const Subvolume&) const = default;
};

/// The btrfs subvolumes in a mount table (/proc/PID/mountinfo), from the option subvol= of each
/// btrfs mount. Each once, in the order of the table; a subvolume mounted twice counts once.
[[nodiscard]] std::vector<Subvolume> mount_subvolumes(std::string_view mountinfo);

/// The clock that a GPU runs at now, in Hz, from one of amdgpu's tables of levels (pp_dpm_sclk):
/// "0: 800Mhz *\n1: 2700Mhz\n", where the star marks the current level.
[[nodiscard]] std::optional<double> current_clock(std::string_view levels);

/// Why the kernel saved its log, from the first line of a pstore record of it ("Panic#1 Part1"):
/// "panic", "oops", "emergency", "shutdown" or "unknown". Empty unless it is the first part, so
/// that each crash counts once.
[[nodiscard]] std::string pstore_reason(std::string_view record);

/// The value of a kernel parameter in /proc/cmdline. Empty if it is missing.
[[nodiscard]] std::string_view kernel_parameter(std::string_view cmdline, std::string_view name);

} // namespace procpolis::sources
