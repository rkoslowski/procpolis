#include <procpolis/sources/fact_parsers.hpp>

#include <catch2/catch_test_macros.hpp>
#include <sys/timex.h>

#include <string>
#include <string_view>
#include <utility>
#include <vector>

using namespace procpolis::sources;
using procpolis::proto::FactEntry;
using procpolis::proto::FactUnit;

namespace {

template <typename... Args>
std::vector<FactEntry> parse(void (*parser)(Args...), auto&&... args) {
    FactList facts;
    parser(args..., facts);
    return std::move(facts).take();
}

FactEntry number(std::string item, std::string key, double value, FactUnit unit = FactUnit::None) {
    return {.item = std::move(item),
            .key = std::move(key),
            .number = value,
            .text = {},
            .unit = unit,
            .counter = false};
}

FactEntry counter(std::string item, std::string key, double value, FactUnit unit = FactUnit::None) {
    auto fact = number(std::move(item), std::move(key), value, unit);
    fact.counter = true;
    return fact;
}

FactEntry text(std::string item, std::string key, std::string value) {
    auto fact = number(std::move(item), std::move(key), 0);
    fact.text = std::move(value);
    return fact;
}

using Facts = std::vector<FactEntry>;

} // namespace

TEST_CASE("parse_meminfo gives sizes in bytes and counts as they are") {
    CHECK(parse(parse_meminfo,
                "MemTotal:       32205980 kB\n"
                "Active(anon):          4 kB\n"
                "HugePages_Total:       3\n"
                "Broken:               -1 kB\n"
                "NoNumber: kB\n"
                "no colon\n"
                "\n"
                "Cut:    17") == Facts{number("", "MemTotal", 32205980.0 * 1024, FactUnit::Bytes),
                                       number("", "Active(anon)", 4096, FactUnit::Bytes),
                                       number("", "HugePages_Total", 3), number("", "Cut", 17)});
}

TEST_CASE("parse_vmstat keeps only the counters that the city shows") {
    CHECK(parse(parse_vmstat,
                "nr_free_pages 12\npgfault 1000\npgfaultx 1\noom_kill 0\npgmajfault x\n") ==
          Facts{counter("", "pgfault", 1000), counter("", "oom_kill", 0)});
}

TEST_CASE("parse_stat tells the processors from their sum") {
    const auto facts = parse(parse_stat,
                             "cpu  300 0 0 0 0 0 0 0 0 0\n"
                             "cpu1 100 1 50 200 25 4 6 8 99 99\n"
                             "cpu7 5\n"
                             "intr 1234 1 2 3\n"
                             "ctxt 77\n"
                             "processes 9\nprocs_running 2\nprocs_blocked 1\nsoftirq 5 5\n",
                             100.0);
    const auto seconds = [](std::string item, std::string key, double value) {
        return counter(std::move(item), std::move(key), value, FactUnit::Seconds);
    };
    REQUIRE(facts.size() == 8 + 8 + 1 + 5);
    CHECK(facts[0] == seconds("", "user", 3));
    CHECK(facts[8] == seconds("cpu1", "user", 1));
    CHECK(facts[11] == seconds("cpu1", "idle", 2));
    CHECK(facts[15] == seconds("cpu1", "steal", 0.08));
    CHECK(facts[16] == seconds("cpu7", "user", 0.05)); // and the rest of the line is missing
    CHECK(Facts(facts.begin() + 17, facts.end()) ==
          Facts{counter("", "interrupts", 1234), counter("", "context switches", 77),
                counter("", "forks", 9), number("", "running", 2),
                number("", "waiting for a disk", 1)});
}

TEST_CASE("parse_loadavg and parse_pressure read fractions") {
    CHECK(parse(parse_loadavg, "1.01 12.18 0.00 3/2070 1365025\n") ==
          Facts{number("", "load 1 min", 1.01), number("", "load 5 min", 12.18),
                number("", "load 15 min", 0), number("", "threads", 2070)});
    CHECK(parse(parse_loadavg, "nan inf 1e5").empty());
    CHECK(parse(parse_pressure, "io", "some avg10=1.50 avg60=x total=2500000\nfull avg10=0.25") ==
          Facts{number("io", "some avg10", 1.5, FactUnit::Percent),
                counter("io", "some total", 2.5, FactUnit::Seconds),
                number("io", "full avg10", 0.25, FactUnit::Percent)});
}

TEST_CASE("parse_interrupts sums up by source and by processor") {
    CHECK(parse(parse_interrupts, "            CPU0       CPU2\n"
                                  "   1:         10          5  IR-IO-APIC    1-edge      i8042\n"
                                  "   9:          0          0  IR-IO-APIC    9-fasteoi   acpi\n"
                                  " 120:          1          0  IR-PCI-MSI 0-edge  snd, usb one\n"
                                  " LOC:        100        200  Local timer interrupts\n"
                                  " ERR:          7\n") ==
          Facts{counter("1", "count", 15), text("1", "device", "i8042"), counter("120", "count", 1),
                text("120", "device", "snd, usb one"), counter("LOC", "count", 300),
                text("LOC", "device", "Local timer interrupts"), counter("ERR", "count", 7),
                counter("cpu0", "interrupts", 118), counter("cpu2", "interrupts", 205)});
    CHECK(parse(parse_interrupts, "").empty());
    CHECK(parse(parse_interrupts, "1: 5 5\n").empty()); // no header, so no processors
}

TEST_CASE("parse_softirqs sums over all processors") {
    CHECK(parse(parse_softirqs, "                    CPU0       CPU1\n"
                                "          HI:          1          2\n"
                                "      NET_RX:          0          0\n") ==
          Facts{counter("HI", "count", 3), counter("NET_RX", "count", 0)});
}

TEST_CASE("parse_swaps undoes escapes and accepts negative priorities") {
    CHECK(parse(parse_swaps,
                "Filename  Type  Size  Used  Priority\n"
                "/my\\040swap\\134 file 8 4 -2\n"
                "broken line\n") == Facts{text("/my swap\\", "type", "file"),
                                          number("/my swap\\", "size", 8192, FactUnit::Bytes),
                                          number("/my swap\\", "used", 4096, FactUnit::Bytes),
                                          number("/my swap\\", "priority", -2)});
}

TEST_CASE("parse_buddyinfo sums the free blocks of all zones") {
    CHECK(parse(parse_buddyinfo,
                "Node 0, zone      DMA      1      2\n"
                "Node 0, zone   Normal     10     20     30\n"
                "zone without a node 5\nNode 0, zone Movable x 3\n",
                4096.0) == Facts{number("", "free blocks of 4 KiB", 11),
                                 number("", "free blocks of 8 KiB", 22),
                                 number("", "free blocks of 16 KiB", 30)});
    CHECK(parse(parse_buddyinfo, "", 4096.0).empty());
}

TEST_CASE("parse_slabinfo keeps the caches that take the most memory") {
    CHECK(parse(parse_slabinfo,
                "slabinfo - version: 2.1\n"
                "# name <active_objs> <num_objs> <objsize> <objperslab> <pagesperslab>\n"
                "small 1 2 8 512 1 : tunables 0 0 0 : slabdata 1 1 0\n"
                "dentry 50 63 192 21 2 : tunables 0 0 0 : slabdata 3 3 0\n"
                "unused 0 0 192 21 1 : tunables 0 0 0 : slabdata 0 0 0\n"
                "cut 5 5 192 21 1 : slabdata\n",
                4096.0) ==
          Facts{number("dentry", "memory", 24576, FactUnit::Bytes), number("dentry", "objects", 50),
                number("small", "memory", 4096, FactUnit::Bytes), number("small", "objects", 1)});
    std::string many;
    for (int i = 0; i < 50; ++i) {
        many += std::format("cache{} 1 1 8 1 1 : tunables 0 0 0 : slabdata 1 {} 0\n", i, i + 1);
    }
    CHECK(parse(parse_slabinfo, many, 4096.0).size() == 20);
}

TEST_CASE("parse_schedstat takes the time waited for each processor") {
    CHECK(parse(parse_schedstat, "version 17\ntimestamp 5\n"
                                 "cpu0 0 0 0 0 0 0 9000000000 2500000000 77\n"
                                 "domain0 MC 03 0 0 0 0 0 0 0 0\ncpu1 0 0 0\n") ==
          Facts{counter("cpu0", "waited for it", 2.5, FactUnit::Seconds)});
}

TEST_CASE("parse_disk_traffic counts bytes, and leaves out what was never used or makes no sense") {
    const auto traffic = [](std::string_view text) {
        FactList facts;
        parse_disk_traffic("sda", text, facts);
        return std::move(facts).take();
    };
    const Facts used{counter("sda", "read", 1024, FactUnit::Bytes),
                     counter("sda", "written", 512, FactUnit::Bytes)};
    CHECK(traffic("     7        0        2     9     3        0        1     4        0 5 6\n") ==
          used);
    CHECK(traffic("7 0 2 9 3 0 1") == used); // kernels only ever added numbers at the end
    CHECK(traffic("0 0 0 0 0 0 0 0 0 0 0\n").empty());
    CHECK(traffic("7 0 2 9 3 0").empty());
    CHECK(traffic("7 0 x 9 3 0 1").empty());
    CHECK(traffic("7 0 nan 9 3 0 inf").empty());
    CHECK(traffic("").empty());
}

TEST_CASE("parse_microphones takes only what can record") {
    CHECK(parse(parse_microphones, "00-03: HDMI 0 : HDMI 0 : playback 1\n"
                                   "01-00: ALC257 Analog : ALC257 Analog : playback 1 : capture 1\n"
                                   "03-00: DMIC hifi-0 :  : capture 1\n"
                                   "x-1: a : b : capture 1\n") ==
          Facts{text("pcmC1D0c", "kind", "microphone"), text("pcmC1D0c", "name", "ALC257 Analog"),
                text("pcmC3D0c", "kind", "microphone"), text("pcmC3D0c", "name", "DMIC hifi-0")});
}

TEST_CASE("parse_cache_size knows the two units of the kernel") {
    CHECK(parse_cache_size("32K") == 32768);
    CHECK(parse_cache_size("16M") == 16777216);
    CHECK_FALSE(parse_cache_size("K").has_value());
    CHECK_FALSE(parse_cache_size("").has_value());
}

TEST_CASE("parse_modules reads users and taint") {
    CHECK(parse(parse_modules, "uas 40960 0 - Live 0x0000000000000000\n"
                               "drm 800 2 evdi,amdgpu, Loading 0x0 (OE)\n"
                               "cut 5\n") ==
          Facts{number("uas", "size", 40960, FactUnit::Bytes), number("uas", "users", 0),
                text("uas", "state", "Live"), number("drm", "size", 800, FactUnit::Bytes),
                number("drm", "users", 2), text("drm", "used by", "evdi,amdgpu"),
                text("drm", "state", "Loading"), text("drm", "taint", "OE")});
}

TEST_CASE("parse_kernel_config tells switched off from unknown") {
    CHECK(parse(parse_kernel_config, "# Linux/x86 Kernel Configuration\n"
                                     "CONFIG_RUST=y\n"
                                     "# CONFIG_MODULE_SIG_FORCE is not set\n"
                                     "CONFIG_HZ=1000\n"
                                     "CONFIG_RUSTY=y\n"
                                     "# CONFIG_ is not set\n") ==
          Facts{text("RUST", "value", "y"), text("MODULE_SIG_FORCE", "value", "n"),
                text("HZ", "value", "1000")});
}

TEST_CASE("Small helpers find what they look for") {
    CHECK(parse_real("-7.25") == -7.25);
    CHECK_FALSE(parse_real(""));
    CHECK_FALSE(parse_real("nan"));
    CHECK_FALSE(parse_real("5 "));

    CHECK(chosen_word("always [madvise] never") == "madvise");
    CHECK(chosen_word(" integrity\n") == "integrity");
    CHECK(chosen_word("]open [never closed") == "]open [never closed");

    CHECK(value_of("A=1\nNAME=\"Blue fin\"\nNAME=second", "NAME") == "Blue fin");
    CHECK(value_of("NAMES=1\nNAME", "NAME").empty());
    CHECK(value_of("title  A city\n", "title", ' ') == "A city");
    CHECK(value_of("X=\"", "X") == "\"");

    CHECK(kernel_parameter("ro root=UUID=5 ostree=/a/b quiet\n", "ostree") == "/a/b");
    CHECK(kernel_parameter("xostree=1 ostree", "ostree").empty());
}

TEST_CASE("FactList limits the length of text") {
    FactList facts;
    facts.text("a", "b", std::string(100'000, 'x'));
    facts.text("a", "empty", "");
    const auto entries = std::move(facts).take();
    REQUIRE(entries.size() == 1);
    CHECK(entries.front().text.size() == 4096);
}

TEST_CASE("The clock is synchronized until the kernel says it isn't") {
    ::timex clock{};
    clock.offset = -1500; // microseconds
    clock.esterror = 2000;
    clock.maxerror = 16000;
    CHECK(parse(parse_clock, TIME_OK, clock) ==
          std::vector{text("system clock", "synchronized", "yes"),
                      number("system clock", "offset", -0.0015, FactUnit::Seconds),
                      number("system clock", "estimated error", 0.002, FactUnit::Seconds),
                      number("system clock", "maximum error", 0.016, FactUnit::Seconds)});
    clock.status = STA_NANO; // the offset is in nanoseconds then
    CHECK(parse(parse_clock, TIME_OK, clock)[1].number == -1.5e-6);
    clock.status = STA_UNSYNC;
    CHECK(parse(parse_clock, TIME_ERROR, clock)[0].text == "no");
}

TEST_CASE("udev's database gives a device's properties by their names") {
    const std::string_view data = "I:123\nE:ID_MODEL=Hub\nE:ID_MODEL_FROM_DATABASE=USB Hub 2.0  \n"
                                  "E:ID_VENDOR_FROM_DATABASE=\nG:seat\n";
    CHECK(udev_property(data, "ID_MODEL") ==
          "Hub"); // not ID_MODEL_FROM_DATABASE, which only begins so
    CHECK(udev_property(data, "ID_MODEL_FROM_DATABASE") == "USB Hub 2.0");
    CHECK(udev_property(data, "ID_VENDOR_FROM_DATABASE").empty());
    CHECK(udev_property(data, "seat").empty()); // a tag, not a property
    CHECK(udev_property("", "ID_MODEL").empty());
    CHECK(udev_property("E:ID_MODEL", "ID_MODEL").empty()); // no "="
}

TEST_CASE("USB class codes have names, except those that say nothing by themselves") {
    CHECK(usb_class_name("03") == "input");
    CHECK(usb_class_name("0E") == "video");
    CHECK(usb_class_name("e0\n") == "wireless");
    CHECK(usb_class_name("00").empty());
    CHECK(usb_class_name("ff").empty());
    CHECK(usb_class_name("3").empty());
    CHECK(usb_class_name("").empty());
}

TEST_CASE("A block device's kind follows from its name, its partition and its mapper UUID") {
    CHECK(block_kind("nvme0n1", false, "", "") == "disk");
    CHECK(block_kind("nvme0n1p3", true, "", "") == "partition");
    CHECK(block_kind("dm-0", false, "CRYPT-LUKS2-0123abcd-luks-0123abcd", "") ==
          "encrypted (LUKS2)");
    CHECK(block_kind("dm-1", false, "CRYPT-PLAIN-swap", "") == "encrypted");
    CHECK(block_kind("dm-2", false, "LVM-abcdef", "") == "logical volume");
    CHECK(block_kind("dm-3", false, "", "") == "mapped");
    CHECK(block_kind("md127", false, "", "raid1") == "RAID (raid1)");
    CHECK(block_kind("zram0", false, "", "") == "compressed memory");
    CHECK(block_kind("loop4", false, "", "") == "loop");
    CHECK(block_kind("dm-4", false, "CRYPT-", "") == "encrypted");
    CHECK(block_kind("", false, "", "") == "disk");
}

TEST_CASE("A GPU's clock is the level with the star") {
    CHECK(current_clock("0: 800Mhz *\n1: 1100Mhz \n2: 2700Mhz \n") == 800e6);
    CHECK(current_clock("0: 1000Mhz \n2: 1600MHz *\n") == 1600e6);
    CHECK_FALSE(current_clock("0: 800Mhz\n1: 1100Mhz\n"));
    CHECK_FALSE(current_clock("0: 2.5GT/s, x8 *\n")); // the PCIe table has other units
    CHECK_FALSE(current_clock("0: Mhz *\n"));
    CHECK_FALSE(current_clock("*"));
    CHECK_FALSE(current_clock(""));
}

TEST_CASE("Mounted btrfs subvolumes come from the option subvol=, each once") {
    const std::string table =
        "60 1 0:36 /root /sysroot ro shared:1 - btrfs /dev/vda3 rw,ssd,subvolid=256,subvol=/root\n"
        "61 60 0:36 /root/etc /etc rw shared:2 - btrfs /dev/vda3 rw,subvol=/root\n"
        "62 60 0:36 /home /var/home rw - btrfs /dev/mapper/luks-x subvol=/home,ssd\n"
        "63 60 0:37 / /boot rw - ext4 /dev/vda2 rw,subvol=/not-btrfs\n"
        "64 60 0:38 / /space rw - btrfs /dev/vda4 rw,subvol=/with\\040space\n"
        "65 60 0:39 / /none rw - btrfs /dev/vda5 rw,ssd\n"
        "66 60 0:40 / /x rw btrfs /dev/vda6 subvol=/no-dash\n";
    CHECK(mount_subvolumes(table) ==
          std::vector<Subvolume>{{.source = "/dev/vda3", .name = "/root"},
                                 {.source = "/dev/mapper/luks-x", .name = "/home"},
                                 {.source = "/dev/vda4", .name = "/with space"}});
    CHECK(mount_subvolumes("").empty());
    CHECK(mount_subvolumes(" - btrfs").empty());
    CHECK(mount_subvolumes(" - btrfs  subvol=").empty());
}

TEST_CASE("A pstore record says why the kernel saved its log, once per crash") {
    CHECK(pstore_reason("Panic#2 Part1\n<0>[ 12.3] Kernel panic - not syncing\n") == "panic");
    CHECK(pstore_reason("Oops#1 Part1\n") == "oops");
    CHECK(pstore_reason("Shutdown#1 Part1") == "shutdown");
    CHECK(pstore_reason("Strange#1 Part1\n") == "unknown");
    CHECK(pstore_reason("Panic#2 Part2\n").empty()); // the same crash, its next part
    CHECK(pstore_reason("Panic#2 Part11\n").empty());
    CHECK(pstore_reason("Panic# Part1\n").empty());
    CHECK(pstore_reason("#1 Part1\n").empty());
    CHECK(pstore_reason("").empty());
    CHECK(pstore_reason(std::string_view{"\x78\x9c\0\xff", 4}).empty()); // still compressed
}

TEST_CASE("A crontab's jobs are its lines that are neither comments nor settings") {
    CHECK(count_cron_jobs("") == 0);
    CHECK(count_cron_jobs("SHELL=/bin/bash\nMAILTO=root\n# m h dom mon dow user command\n"
                          "17 * * * * root cd / && run-parts /etc/cron.hourly\n\n"
                          "  @reboot root /usr/bin/x A=b\n") == 2);
    CHECK(count_cron_jobs("no newline at the end") == 1);
}

TEST_CASE("A group is frozen only when cgroup.events says so") {
    CHECK(parse(parse_group_frozen, "/app.slice", "populated 1\nfrozen 1\n") ==
          std::vector{text("/app.slice", "frozen", "yes")});
    CHECK(parse(parse_group_frozen, "/app.slice", "populated 1\nfrozen 0\n").empty());
    CHECK(parse(parse_group_frozen, "/app.slice", "frozen\n").empty());
    CHECK(parse(parse_group_frozen, "/", "").empty());
}

TEST_CASE("A group's processors are told only when it may not use all of them") {
    CHECK(parse(parse_group_cpuset, "/pinned.service", "2-3\n", "0-15\n") ==
          std::vector{text("/pinned.service", "may use processors", "2-3")});
    CHECK(parse(parse_group_cpuset, "/system.slice", "0-15\n", "0-15\n").empty());
    CHECK(parse(parse_group_cpuset, "/old", "", "0-15\n").empty()); // no cpuset controller
}
