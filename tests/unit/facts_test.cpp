#include <procpolis/sources/facts.hpp>

#include "fake_system.hpp"

#include <catch2/catch_test_macros.hpp>

#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <format>
#include <fstream>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

using namespace procpolis;
using namespace std::string_view_literals;

namespace {

class FakeSystem : public test::FakeSystem {
public:
    /// The facts of one group as "item|key|value" lines, which are easy to compare.
    [[nodiscard]] std::vector<std::string> read(std::string_view group) const {
        std::vector<std::string> lines;
        for (const auto readers : {sources::vital_facts(), sources::group_facts(),
                                   sources::slow_facts(), sources::device_facts()}) {
            for (const auto& reader : readers) {
                if (reader.group != group) {
                    continue;
                }
                for (const auto& fact : sources::read_facts(root(), reader).entries) {
                    lines.push_back(
                        fact.item + '|' + fact.key + '|' +
                        (fact.text.empty() ? std::format("{}", fact.number) : fact.text));
                }
            }
        }
        return lines;
    }
};

using Lines = std::vector<std::string>;

} // namespace

TEST_CASE("SystemRoot never leaves its directory") {
    const FakeSystem system;
    system.write("etc/inside", " yes \n");
    system.link("absolute", "/etc/inside");
    system.link("upwards", "../../../../../../../../etc/inside");
    system.link("chain", "absolute");
    const auto root = system.root();
    CHECK(root.read_word("absolute") == "yes");
    CHECK(root.read_word("upwards") == "yes");
    CHECK(root.read_word("../../etc/inside") == "yes");
    CHECK(root.final_name("chain") == "inside");
    CHECK(root.final_name("missing").empty());
    CHECK(root.read_word("missing").empty());
    CHECK_FALSE(root.read("etc").has_value()); // a directory
    CHECK(root.list("missing").empty());

    system.write("numbers/hwmon10", "");
    system.write("numbers/hwmon9", "");
    CHECK(root.list("numbers") == Lines{"hwmon9", "hwmon10"});
}

TEST_CASE("No reader needs any file to exist") {
    const FakeSystem system;
    for (const auto readers :
         {sources::vital_facts(), sources::slow_facts(), sources::device_facts()}) {
        for (const auto& reader : readers) {
            CAPTURE(reader.group);
            const auto facts = sources::read_facts(system.root(), reader);
            CHECK(facts.name == reader.group);
            // The clock comes from the kernel (adjtimex), not from a file.
            CHECK((facts.entries.empty() || reader.group == "security" || reader.group == "clock"));
        }
    }
}

TEST_CASE("Sensors get a name, a unit and a limit") {
    const FakeSystem system;
    const std::string hwmon = "sys/class/hwmon/";
    system.write(hwmon + "hwmon0/name", "nvme\n");
    system.write(hwmon + "hwmon0/temp1_input", "41850\n");
    system.write(hwmon + "hwmon0/temp1_label", "Composite\n");
    system.write(hwmon + "hwmon0/temp1_crit", "86850\n");
    system.write(hwmon + "hwmon0/temp1_max", "1\n");
    system.write(hwmon + "hwmon0/temp2_input", "no number\n");
    system.write(hwmon + "hwmon2/name", "spd5118\n");
    system.write(hwmon + "hwmon2/temp1_input", "-5000\n");
    system.write(hwmon + "hwmon10/name", "spd5118\n");
    system.write(hwmon + "hwmon10/fan1_input", "1984\n");
    CHECK(system.read("sensors") ==
          Lines{"nvme Composite|temperature|41.85", "nvme Composite|critical|86.85",
                "spd5118 temp1|temperature|-5", "spd5118 #2 fan1|speed|1984"});
}

TEST_CASE("Input devices are named, and udev says what they are") {
    const FakeSystem system;
    system.write("sys/class/input/event3/device/name", "A keyboard\n");
    system.write("sys/class/input/event3/dev", "13:67\n");
    system.write("run/udev/data/c13:67", "E:ID_INPUT=1\nE:ID_INPUT_KEY=1\nE:ID_INPUT_KEYBOARD=1\n");
    system.write("sys/class/input/event4/device/name", "A mouse\n");
    system.write("sys/class/input/event4/dev", "13:68\n");
    system.write("run/udev/data/c13:68", "E:ID_INPUT_MOUSE=1\n");
    system.write("sys/class/input/event5/device/name", "No udev\n");
    system.write("sys/class/input/event5/dev", "13:69\n");
    system.write("sys/class/input/mouse0/dev", "13:32\n");
    CHECK(system.read("input devices") == Lines{"event3|name|A keyboard", "event3|kind|keyboard",
                                                "event4|name|A mouse", "event4|kind|mouse",
                                                "event5|name|No udev"});
    CHECK(sources::parse_input_kind("E:ID_INPUT_KEY=1\nE:ID_INPUT_KEYBOARD=0\n") == "buttons");
    CHECK(sources::parse_input_kind("").empty());
}

TEST_CASE("sudo's files are followed where they include others") {
    const FakeSystem system;
    system.write("etc/sudoers",
                 "root ALL=(ALL) ALL\n%wheel ALL=(ALL) ALL\n@includedir /etc/sudoers.d\n"
                 "@include local\n@include /etc/sudoers\n");
    system.write("etc/sudoers.d/admins", "alice ALL=(ALL) NOPASSWD: ALL\n");
    system.write("etc/sudoers.d/old.rpmsave", "mallory ALL=(ALL) ALL\n"); // skipped, as by sudo
    system.write("etc/sudoers.d/backup~", "mallory ALL=(ALL) ALL\n");
    system.write("etc/local", "bob ALL=/usr/bin/systemctl\n");
    CHECK(system.read("sudo") == Lines{"%wheel|may|do everything as root", "%wheel|password|asked",
                                       "alice|may|do everything as root",
                                       "alice|password|not asked", "bob|may|run some commands",
                                       "bob|commands|/usr/bin/systemctl",
                                       "root|may|do everything as root", "root|password|asked"});
}

TEST_CASE("The battery is described without what identifies it") {
    const FakeSystem system;
    system.write(
        "sys/class/power_supply/BAT0/uevent",
        "POWER_SUPPLY_NAME=BAT0\nPOWER_SUPPLY_TYPE=Battery\nPOWER_SUPPLY_STATUS=Not charging\n"
        "POWER_SUPPLY_CAPACITY=79\nPOWER_SUPPLY_ENERGY_NOW=42750000\n"
        "POWER_SUPPLY_SERIAL_NUMBER= 1234\nPOWER_SUPPLY_MANUFACTURER=X\n");
    CHECK(system.read("power") == Lines{"BAT0|type|Battery", "BAT0|status|Not charging",
                                        "BAT0|charge|79", "BAT0|energy|42.75"});
}

TEST_CASE("Protection is reported as it is, without a judgment") {
    const FakeSystem system;
    const auto has = [&](const std::string& line) {
        return std::ranges::contains(system.read("security"), line);
    };
    CHECK(has("SELinux|value|off"));
    CHECK(has("Secure Boot|value|not possible: started without UEFI"));
    const std::string variable =
        "sys/firmware/efi/efivars/SecureBoot-8be4df61-93ca-11d2-aa0d-00e098032b8c";
    system.write(variable, {"\6\0\0\0\1", 5});
    CHECK(has("Secure Boot|value|on"));
    system.write(variable, {"\6\0\0\0\0", 5});
    CHECK(has("Secure Boot|value|off"));
    system.write(variable, "\6");
    CHECK(has("Secure Boot|value|unknown"));
    system.write("sys/fs/selinux/enforce", "0");
    CHECK(has("SELinux|value|permissive"));
    system.write("sys/kernel/security/lockdown", "none [integrity] confidentiality\n");
    CHECK(has("lockdown|value|integrity"));
    system.write("proc/sys/kernel/yama/ptrace_scope", "1\n");
    CHECK(has("kernel.yama.ptrace_scope|value|1"));

    const std::string integrity = "sys/kernel/security/integrity/";
    CHECK_FALSE(has("IMA|value|measures nothing")); // no securityfs: no tower
    system.write(integrity + "ima/runtime_measurements_count", "1\n");
    system.write(integrity + "evm/evm", "0");
    CHECK(has("IMA|value|measures nothing"));
    CHECK(has("EVM|value|off"));
    system.write(integrity + "ima/runtime_measurements_count", "1834\n");
    system.write(integrity + "evm/evm", "6");
    CHECK(has("IMA|value|measures files"));
    CHECK(has("IMA|measured|1834"));
    CHECK(has("EVM|value|on"));

    system.write("sys/kernel/security/lsm", "capability,,yama,bpf");
    CHECK(system.read("security modules") ==
          Lines{"capability|position|1", "yama|position|3", "bpf|position|4"});
}

TEST_CASE("Thunderbolt counts as careful as its least careful controller") {
    const FakeSystem system;
    const auto told = [&](const std::string& value) {
        return std::ranges::contains(system.read("security"), "Thunderbolt|value|" + value);
    };
    const std::string bus = "sys/bus/thunderbolt/devices/";
    system.write(bus + "0-0/security", "none\n"); // a device, not a controller
    CHECK_FALSE(told("any device is let in"));
    system.write(bus + "domain0/security", "user\n");
    system.write(bus + "domain0/iommu_dma_protection", "1\n");
    CHECK(told("new devices need approval, memory is shielded"));
    system.write(bus + "domain1/security", "none\n");
    system.write(bus + "domain1/iommu_dma_protection", "0\n");
    system.write(bus + "domain2/security", "user\n");
    system.write(bus + "domain2/iommu_dma_protection", "1\n");
    CHECK(told("any device is let in"));

    system.write("sys/class/tpm/tpm0/tpm_version_major", "2\n");
    CHECK(std::ranges::contains(system.read("security"),
                                "Secure Boot|security chip (TPM)|version 2"));
}

TEST_CASE("Caches of a processor name who shares them, beyond their own core") {
    const FakeSystem system;
    const std::string cpu = "sys/devices/system/cpu/cpu0/";
    system.write(cpu + "topology/thread_siblings_list", "0-1\n");
    system.write(cpu + "cache/index0/level", "1\n");
    system.write(cpu + "cache/index0/type", "Data\n");
    system.write(cpu + "cache/index0/size", "32K\n");
    system.write(cpu + "cache/index0/shared_cpu_list", "0-1\n");
    system.write(cpu + "cache/index3/level", "3\n");
    system.write(cpu + "cache/index3/type", "Unified\n");
    system.write(cpu + "cache/index3/size", "16M\n");
    system.write(cpu + "cache/index3/shared_cpu_list", "0-15\n");
    const auto lines = system.read("processors");
    CHECK(std::ranges::contains(lines, "cpu0|L1 data cache|32768"));
    CHECK_FALSE(std::ranges::contains(lines, "cpu0|L1 data cache shared by|0-1"));
    CHECK(std::ranges::contains(lines, "cpu0|L3 cache|16777216"));
    CHECK(std::ranges::contains(lines, "cpu0|L3 cache shared by|0-15"));
}

TEST_CASE("The energy meters are named after the processor and its parts") {
    const FakeSystem system;
    const std::string base = "sys/class/powercap/";
    system.write(base + "intel-rapl/enabled", "1\n");
    system.write(base + "intel-rapl:0/name", "package-0\n");
    system.write(base + "intel-rapl:0/energy_uj", "65000000\n");
    system.write(base + "intel-rapl:0:0/name", "core\n");
    system.write(base + "intel-rapl:0:0/energy_uj", "nonsense\n");
    CHECK(system.read("energy") == Lines{"package-0|energy|65"});
    system.write(base + "intel-rapl:0:0/energy_uj", "1500000\n");
    CHECK(system.read("energy") == Lines{"package-0|energy|65", "package-0 core|energy|1.5"});
}

TEST_CASE("PCI devices: what each is, its driver and module, IOMMU group and bridge") {
    const FakeSystem system;
    const std::string bridge = "sys/devices/pci0000:00/0000:00:08.1";
    const std::string gpu = bridge + "/0000:c4:00.0";
    system.write(bridge + "/class", "0x060400\n");
    system.write(gpu + "/class", "0x030000\n");
    system.write(gpu + "/vendor", "0x1002\n");
    system.write(gpu + "/device", "0x15bf\n");
    system.write("sys/module/amdgpu/refcnt", "1\n");
    system.link("sys/bus/pci/drivers/amdgpu/module", "../../../../module/amdgpu");
    system.link(gpu + "/driver", "../../../../bus/pci/drivers/amdgpu");
    system.write("sys/kernel/iommu_groups/13/type", "DMA\n");
    system.link(gpu + "/iommu_group", "../../../../kernel/iommu_groups/13");
    system.link("sys/bus/pci/devices/0000:00:08.1", "../../../devices/pci0000:00/0000:00:08.1");
    system.link("sys/bus/pci/devices/0000:c4:00.0",
                "../../../devices/pci0000:00/0000:00:08.1/0000:c4:00.0");
    system.write("run/udev/data/+pci:0000:c4:00.0",
                 "E:ID_PCI_CLASS_FROM_DATABASE=Display controller\n"
                 "E:ID_PCI_SUBCLASS_FROM_DATABASE=VGA compatible controller\n"
                 "E:ID_VENDOR_FROM_DATABASE=Example Graphics\nE:ID_MODEL_FROM_DATABASE=Phoenix\n");
    CHECK(system.read("pci devices") ==
          Lines{"0000:00:08.1|kind|0x060400", "0000:c4:00.0|kind|VGA compatible controller",
                "0000:c4:00.0|class|Display controller", "0000:c4:00.0|vendor|Example Graphics",
                "0000:c4:00.0|model|Phoenix", "0000:c4:00.0|driver|amdgpu",
                "0000:c4:00.0|module|amdgpu", "0000:c4:00.0|IOMMU group|13",
                "0000:c4:00.0|behind|0000:00:08.1"});
}

TEST_CASE("Block devices: disk, partition, encryption and btrfs, each on the one below") {
    const FakeSystem system;
    const std::string disk = "sys/devices/pci0000:00/0000:00:02.4/0000:03:00.0/nvme/nvme0/nvme0n1";
    system.write("sys/bus/pci/devices/0000:03:00.0/class", "0x010802\n");
    system.write(disk + "/size", "2000\n");
    system.write(disk + "/dev", "259:0\n");
    system.write(disk + "/removable", "0\n");
    system.write(disk + "/ro", "0\n");
    system.write(disk + "/queue/rotational", "0\n");
    system.write(disk + "/device/model", "Example SSD 1TB      \n");
    system.write(disk + "/nvme0n1p2/size", "1000\n");
    system.write(disk + "/nvme0n1p2/partition", "2\n");
    system.write(disk + "/nvme0n1p2/dev", "259:2\n");
    system.write("run/udev/data/b259:2", "E:ID_FS_TYPE=crypto_LUKS\nE:ID_FS_UUID=0123\n");
    const std::string mapped = "sys/devices/virtual/block/dm-0";
    system.write(mapped + "/size", "990\n");
    system.write(mapped + "/dev", "253:0\n");
    system.write(mapped + "/dm/name", "luks-0123\n");
    system.write(mapped + "/dm/uuid", "CRYPT-LUKS2-0123-luks-0123\n");
    system.link(mapped + "/slaves/nvme0n1p2", "../../../../pci0000:00/0000:00:02.4/0000:03:00.0/"
                                              "nvme/nvme0/nvme0n1/nvme0n1p2");
    system.write("run/udev/data/b253:0", "E:ID_FS_TYPE=btrfs\n");
    system.write("sys/devices/virtual/block/loop0/size", "0\n");
    // A CD drive without a disc: the kernel makes up a size, only udev knows.
    system.write("sys/devices/virtual/block/sr0/size", "2097151\n");
    system.write("sys/devices/virtual/block/sr0/dev", "11:0\n");
    system.write("run/udev/data/b11:0", "E:ID_CDROM=1\nE:ID_CDROM_DVD=1\n");
    system.link("sys/class/block/sr0", "../../devices/virtual/block/sr0");
    system.write("proc/1/mountinfo",
                 "60 1 0:36 /root / rw - btrfs /dev/mapper/luks-0123 rw,subvol=/root\n"
                 "61 60 0:36 /home /home rw - btrfs /dev/mapper/luks-0123 rw,subvol=/home\n");
    system.link("sys/class/block/nvme0n1", "../../devices/pci0000:00/0000:00:02.4/0000:03:00.0/"
                                           "nvme/nvme0/nvme0n1");
    system.link("sys/class/block/nvme0n1p2", "../../devices/pci0000:00/0000:00:02.4/0000:03:00.0/"
                                             "nvme/nvme0/nvme0n1/nvme0n1p2");
    system.link("sys/class/block/dm-0", "../../devices/virtual/block/dm-0");
    system.link("sys/class/block/loop0", "../../devices/virtual/block/loop0");
    CHECK(system.read("block devices") ==
          Lines{"dm-0|kind|encrypted (LUKS2)", "dm-0|size|506880", "dm-0|on|nvme0n1p2",
                "dm-0|device file|/dev/mapper/luks-0123", "dm-0|filesystem|btrfs",
                "dm-0|subvolumes|/root, /home", "nvme0n1|kind|disk", "nvme0n1|size|1024000",
                "nvme0n1|model|Example SSD 1TB", "nvme0n1|connected by|nvme",
                "nvme0n1|behind|0000:03:00.0", "nvme0n1|medium|flash", "nvme0n1p2|kind|partition",
                "nvme0n1p2|size|512000", "nvme0n1p2|on|nvme0n1",
                "nvme0n1p2|filesystem|crypto_LUKS"});
}

TEST_CASE("Disk traffic is read for whole devices that were used") {
    const FakeSystem system;
    const std::string disk = "sys/devices/pci0000:00/nvme/nvme0/nvme0n1";
    system.write(disk + "/size", "2000\n");
    system.write(disk + "/stat", "5 0 100 1 5 0 200 1 0 1 1\n");
    system.write(disk + "/nvme0n1p1/stat", "5 0 100 1 5 0 200 1 0 1 1\n");
    system.link("sys/block/nvme0n1", "../devices/pci0000:00/nvme/nvme0/nvme0n1");
    system.write("sys/devices/virtual/block/loop0/stat", "0 0 0 0 0 0 0 0 0 0 0\n");
    system.link("sys/block/loop0", "../devices/virtual/block/loop0");
    // It was used and let go: the kernel still knows its traffic, but there is nothing behind it.
    system.write("sys/devices/virtual/block/loop1/size", "0\n");
    system.write("sys/devices/virtual/block/loop1/stat", "11 0 28 1 0 0 0 0 0 1 1\n");
    system.link("sys/block/loop1", "../devices/virtual/block/loop1");
    CHECK(system.read("disk traffic") == Lines{"nvme0n1|read|51200", "nvme0n1|written|102400"});
}

TEST_CASE("GPUs: how busy, their memory, and the displays; a sleeping one is left asleep") {
    const FakeSystem system;
    const std::string gpu = "sys/devices/pci0000:00/0000:00:08.1/0000:c4:00.0";
    system.write("sys/bus/pci/drivers/amdgpu/bind", "");
    system.link(gpu + "/driver", "../../../../bus/pci/drivers/amdgpu");
    system.link(gpu + "/subsystem", "../../../../bus/pci");
    system.write(gpu + "/power/runtime_status", "active\n");
    system.write(gpu + "/gpu_busy_percent", "37\n");
    system.write(gpu + "/mem_info_vram_total", "1073741824\n");
    system.write(gpu + "/pp_dpm_sclk", "0: 800Mhz \n1: 2700Mhz *\n");
    system.write(gpu + "/drm/card1/card1-eDP-1/enabled", "enabled\n");
    system.write(gpu + "/drm/card1/card1-DP-1/enabled", "disabled\n");
    system.link("sys/class/drm/card1",
                "../../devices/pci0000:00/0000:00:08.1/0000:c4:00.0/drm/card1");
    system.link("sys/class/drm/card1-eDP-1",
                "../../devices/pci0000:00/0000:00:08.1/0000:c4:00.0/drm/card1/card1-eDP-1");
    system.link("sys/class/drm/card1-DP-1",
                "../../devices/pci0000:00/0000:00:08.1/0000:c4:00.0/drm/card1/card1-DP-1");
    system.link("sys/class/drm/renderD128",
                "../../devices/pci0000:00/0000:00:08.1/0000:c4:00.0/drm/renderD128");
    system.link(gpu + "/drm/card1/device", "../../../0000:c4:00.0");
    const std::string asleep = "sys/devices/pci0000:00/0000:00:01.1/0000:01:00.0";
    system.link(asleep + "/subsystem", "../../../../bus/pci");
    system.write(asleep + "/power/runtime_status", "suspended\n");
    system.write(asleep + "/gpu_busy_percent", "0\n"); // reading it would wake the GPU
    system.link(asleep + "/drm/card0/device", "../../../0000:01:00.0");
    system.link("sys/class/drm/card0",
                "../../devices/pci0000:00/0000:00:01.1/0000:01:00.0/drm/card0");
    CHECK(system.read("gpus") ==
          Lines{"card0|device|0000:01:00.0", "card0|power|suspended", "card1|driver|amdgpu",
                "card1|device|0000:c4:00.0", "card1|displays|eDP-1", "card1|power|active",
                "card1|busy|37", "card1|memory|1073741824", "card1|clock|2.7e+09"});
}

TEST_CASE("USB devices: what each is, the kinds of its interfaces, and the hub it hangs on") {
    const FakeSystem system;
    const std::string bus = "sys/devices/pci0000:00/0000:c4:00.3/usb1";
    const auto device = [&](const std::string& path, const std::string& dev,
                            const std::string& klass) {
        system.write(path + "/dev", dev + "\n");
        system.write(path + "/bDeviceClass", klass + "\n");
        system.write(path + "/speed", "480\n");
        system.write(path + "/removable", "fixed\n");
    };
    device(bus, "189:0", "09");
    device(bus + "/1-3", "189:1", "09");
    system.write(bus + "/1-3/1-3:1.0/bInterfaceClass", "09\n");
    system.link(bus + "/1-3/1-3:1.0/driver", "../../../../../../bus/usb/drivers/hub");
    device(bus + "/1-3/1-3.1", "189:2", "00");
    system.write(bus + "/1-3/1-3.1/manufacturer", "Some Maker\n");
    system.write(bus + "/1-3/1-3.1/product", "Keyboard\n");
    system.write(bus + "/1-3/1-3.1/serial", "SECRET-123\n");
    for (const auto* interface : {"1-3.1:1.0", "1-3.1:1.1"}) {
        system.write(bus + "/1-3/1-3.1/" + interface + "/bInterfaceClass", "03\n");
        system.link(bus + "/1-3/1-3.1/" + interface + "/driver",
                    "../../../../../../../bus/usb/drivers/usbhid");
    }
    system.write("sys/bus/usb/drivers/hub/bind", "");
    system.write("sys/module/usbhid/refcnt", "1\n");
    system.link("sys/bus/usb/drivers/usbhid/module", "../../../../module/usbhid");
    system.write("run/udev/data/c189:1",
                 "E:ID_VENDOR_FROM_DATABASE=Hub Maker\nE:ID_MODEL_FROM_DATABASE=Hub\n");
    system.link("sys/bus/usb/devices/usb1", "../../../devices/pci0000:00/0000:c4:00.3/usb1");
    system.link("sys/bus/usb/devices/1-3", "../../../devices/pci0000:00/0000:c4:00.3/usb1/1-3");
    system.link("sys/bus/usb/devices/1-3:1.0",
                "../../../devices/pci0000:00/0000:c4:00.3/usb1/1-3/1-3:1.0");
    system.link("sys/bus/usb/devices/1-3.1",
                "../../../devices/pci0000:00/0000:c4:00.3/usb1/1-3/1-3.1");
    const auto lines = system.read("usb devices");
    const auto has = [&](const std::string& line) { return std::ranges::contains(lines, line); };
    CHECK(has("usb1|controller|0000:c4:00.3"));
    CHECK(has("1-3|vendor|Hub Maker"));
    CHECK(has("1-3|kind|hub"));
    CHECK(has("1-3|driver|hub"));
    CHECK(has("1-3|behind|usb1"));
    CHECK(has("1-3|removable|no"));
    CHECK(has("1-3|speed in Mbit/s|480"));
    CHECK(has("1-3.1|vendor|Some Maker")); // not in the database: what it calls itself
    CHECK(has("1-3.1|model|Keyboard"));
    CHECK(has("1-3.1|kind|input")); // from its interfaces, once
    CHECK(has("1-3.1|driver|usbhid"));
    CHECK(has("1-3.1|module|usbhid"));
    CHECK(std::ranges::none_of(
        lines, [](const auto& line) { return line.starts_with("1-3|module"); })); // built in
    CHECK(has("1-3.1|behind|1-3"));
    CHECK(std::ranges::none_of(lines, [](const auto& line) { return line.contains("SECRET"); }));
}

TEST_CASE("Kernel crashes: reports in pstore, and those systemd-pstore kept") {
    const FakeSystem system;
    CHECK(system.read("kernel crashes").empty());
    // Two parts of one oops, still in the firmware's memory.
    system.write("sys/fs/pstore/dmesg-efi-171000000001001", "Oops#1 Part1\n<4>[ 1.0] BUG\n");
    system.write("sys/fs/pstore/dmesg-efi-171000000001002", "Oops#1 Part2\n<4>[ 0.9] before\n");
    system.write("sys/fs/pstore/console-ramoops-0", "Panic#9 Part1\n"); // not a dmesg record
    // A panic that systemd-pstore moved at an earlier start.
    const std::string kept = "var/lib/systemd/pstore/1690000000/dmesg-efi-169000000001001";
    system.write(kept, "Panic#1 Part1\n");
    std::filesystem::last_write_time(
        system.path(kept), std::chrono::clock_cast<std::chrono::file_clock>(
                               std::chrono::sys_seconds{std::chrono::seconds{1'600'000'000}}));
    const auto lines = system.read("kernel crashes");
    CHECK(std::ranges::contains(lines, "|crashes|2"));
    CHECK(std::ranges::contains(lines, "|last reason|oops")); // the newer one
}

TEST_CASE("Images: which one runs, which one is next, which one is kept") {
    const FakeSystem system;
    const std::string deploy = "sysroot/ostree/deploy/default/deploy/";
    const auto add_image = [&](const std::string& checksum, const std::string& version) {
        system.write(deploy + checksum + ".0/usr/lib/os-release",
                     "NAME=\"City OS\"\nOSTREE_VERSION='" + version + "'\n");
        system.write(deploy + checksum + ".0/usr/lib/modules/6." + version + "/config", "");
        system.write(deploy + checksum + ".0.origin",
                     "[origin]\ncontainer-image-reference=docker://example/" + version + "\n");
        // A time that a reader can check: 2023-11-14 22:13:20 UTC.
        std::filesystem::last_write_time(
            system.path(deploy + checksum + ".0"),
            std::chrono::clock_cast<std::chrono::file_clock>(
                std::chrono::sys_seconds{std::chrono::seconds{1'700'000'000}}));
    };
    const auto add_entry = [&](const std::string& checksum, const std::string& menu) {
        system.link("sysroot/ostree/boot.1/default/" + checksum + "/0",
                    "../../../deploy/default/deploy/" + checksum + ".0");
        system.write("boot/loader/entries/" + menu + ".conf",
                     "title " + menu + "\nversion " + menu + "\nlinux /vmlinuz\noptions quiet " +
                         "ostree=/ostree/boot.1/default/" + checksum + "/0 rw\n");
    };
    system.link("ostree", "sysroot/ostree");
    add_image("aaaaaaaaaaaaaaaa", "1");
    add_image("bbbbbbbbbbbbbbbb", "2");
    add_entry("aaaaaaaaaaaaaaaa", "10");
    add_entry("bbbbbbbbbbbbbbbb", "9");
    const auto boot = [&](const std::string& checksum) {
        system.write("proc/cmdline", "rw ostree=/ostree/boot.1/default/" + checksum + "/0\n");
    };
    const auto states = [&] {
        Lines lines = system.read("images");
        std::erase_if(lines, [](const std::string& line) { return !line.contains("|state|"); });
        return lines;
    };

    boot("aaaaaaaaaaaaaaaa");
    CHECK(system.read("images") ==
          Lines{"aaaaaaaaaa.0|state|running", "aaaaaaaaaa.0|system|City OS",
                "aaaaaaaaaa.0|version|1", "aaaaaaaaaa.0|kernel|6.1",
                "aaaaaaaaaa.0|image|docker://example/1", "aaaaaaaaaa.0|arrived|1.7e+09",
                "bbbbbbbbbb.0|state|kept", "bbbbbbbbbb.0|system|City OS", "bbbbbbbbbb.0|version|2",
                "bbbbbbbbbb.0|kernel|6.2", "bbbbbbbbbb.0|image|docker://example/2",
                "bbbbbbbbbb.0|arrived|1.7e+09"});
    // Layered and removed packages, as rpm-ostree writes them.
    system.write(deploy + "aaaaaaaaaaaaaaaa.0.origin",
                 "[origin]\ncontainer-image-reference=x\n\n[packages]\nrequested=vim;htop;;\n\n"
                 "[overrides]\nremove=firefox;\n");
    const auto packages = system.read("images");
    CHECK(std::ranges::contains(packages, "aaaaaaaaaa.0|added packages|vim, htop"));
    CHECK(std::ranges::contains(packages, "aaaaaaaaaa.0|removed packages|firefox"));
    // After a rollback, the menu starts another image than the one that runs.
    boot("bbbbbbbbbbbbbbbb");
    CHECK(states() == Lines{"aaaaaaaaaa.0|state|starts next", "bbbbbbbbbb.0|state|running"});
    // After an update, a new image waits for the shutdown and has no entry yet.
    add_image("cccccccccccccccc", "3");
    system.write("run/ostree/staged-deployment", "x");
    CHECK(states() == Lines{"aaaaaaaaaa.0|state|kept", "bbbbbbbbbb.0|state|running",
                            "cccccccccc.0|state|starts next"});
}

TEST_CASE("follow_facts reads at once, again later, and stops without waiting") {
    const FakeSystem system;
    const auto root = system.root();
    std::atomic<int> batches = 0;
    const auto run = [&](std::chrono::milliseconds interval) {
        return std::jthread{[&, interval](const std::stop_token& stop) {
            sources::follow_facts(
                root, sources::vital_facts().first(1), interval,
                [&](const model::Batch& batch) {
                    batches += static_cast<int>(batch.facts.size());
                    batches.notify_all();
                },
                stop);
        }};
    };
    {
        const auto thread = run(std::chrono::milliseconds{1});
        for (int seen = batches; seen < 3; seen = batches) {
            batches.wait(seen);
        }
    }
    batches = 0;
    const auto start = std::chrono::steady_clock::now();
    {
        const auto thread = run(std::chrono::hours{1});
        batches.wait(0);
    } // asks it to stop and waits for it
    CHECK(batches == 1);
    CHECK(std::chrono::steady_clock::now() - start < std::chrono::seconds{10});
}

TEST_CASE("read_users knows those of the image and those that systemd makes up") {
    const FakeSystem system;
    system.write("etc/passwd", "root:x:0:0:Super User:/root:/bin/bash\n"
                               "# a comment\n"
                               "+::::::\n"
                               "broken\n"
                               "broken2:x:abc:1::/:\n"
                               "anna:x:1000:1000:Her Real Name:/home/anna:/bin/zsh\n");
    system.write("usr/lib/passwd", "root:x:99:99::/elsewhere:/bin/false\n"
                                   "daemon:x:2:2:daemon:/sbin:/usr/sbin/nologin\n");
    system.write("run/systemd/dynamic-uid/61234", "made-up\n");
    system.write("run/systemd/dynamic-uid/direct:made-up", "");
    CHECK(system.read("users") == Lines{"root|id|0", "root|group|0", "root|home|/root",
                                        "root|shell|/bin/bash", "anna|id|1000", "anna|group|1000",
                                        "anna|home|/home/anna", "anna|shell|/bin/zsh",
                                        "daemon|id|2", "daemon|group|2", "daemon|home|/sbin",
                                        "daemon|shell|/usr/sbin/nologin", "made-up|id|61234",
                                        "made-up|shell|none: exists only while its service runs"});
}

TEST_CASE("read_groups says who belongs to them") {
    const FakeSystem system;
    system.write("etc/group", "wheel:x:10:anna,ben\nanna:x:1000:\nbroken:x\n");
    system.write("usr/lib/group", "kvm:x:36:qemu\nwheel:x:10:\n");
    CHECK(system.read("groups") == Lines{"wheel|id|10", "wheel|members|anna,ben", "anna|id|1000",
                                         "kvm|id|36", "kvm|members|qemu"});
}

TEST_CASE("read_control_groups walks the tree and says what each group uses") {
    const FakeSystem system;
    const std::string tree = "sys/fs/cgroup/";
    system.write(tree + "cpu.stat",
                 "usage_usec 9000000\nuser_usec 1\n"); // the root has little more
    system.write(tree + "system.slice/cpu.stat", "usage_usec 2500000\n");
    system.write(tree + "system.slice/cpu.max", "max 100000\n");
    system.write(tree + "system.slice/memory.current", "4096\n");
    system.write(tree + "system.slice/memory.max", "max\n");
    const auto service = tree + "system.slice/a\\x2db.service/";
    system.write(service + "cpu.max", "50000 100000\n");
    system.write(service + "memory.max", "8192\n");
    system.write(service + "pids.current", "3\n");
    system.write(service + "pids.max", "10\n");
    system.write(service + "cgroup.events", "populated 1\nfrozen 1\n");
    system.write(tree + "cpuset.cpus.effective", "0-3\n");
    system.write(tree + "system.slice/cpuset.cpus.effective", "0-3\n"); // all: nothing to say
    system.write(service + "cpuset.cpus.effective", "1\n");
    // A disk, and an encrypted one on top of it. Nothing may count twice.
    system.write("sys/dev/block/259:0/device/model", "x");
    system.write("sys/dev/block/253:0/size", "1");
    system.write(service + "io.stat", "259:0 rbytes=100 wbytes=20 rios=1 wios=1 dbytes=0 dios=0\n"
                                      "253:0 rbytes=100 wbytes=20 rios=1 wios=1 dbytes=0 dios=0\n");
    system.write(service + "memory.pressure", "some avg10=1.50 avg60=0.00 avg300=0.00 total=1\n"
                                              "full avg10=9.00 avg60=0.00 avg300=0.00 total=1\n");
    CHECK(system.read("control groups") ==
          Lines{"/|processor time|9", "/system.slice|processor time|2.5",
                "/system.slice|memory|4096", "/system.slice/a\\x2db.service|processor limit|0.5",
                "/system.slice/a\\x2db.service|memory limit|8192",
                "/system.slice/a\\x2db.service|read|100",
                "/system.slice/a\\x2db.service|written|20",
                "/system.slice/a\\x2db.service|threads|3",
                "/system.slice/a\\x2db.service|thread limit|10",
                "/system.slice/a\\x2db.service|frozen|yes",
                "/system.slice/a\\x2db.service|may use processors|1",
                "/system.slice/a\\x2db.service|waiting for memory|1.5"});
}

TEST_CASE("read_control_groups ends, however many groups somebody makes") {
    const FakeSystem system;
    for (int i = 0; i < 2100; ++i) {
        system.write(std::format("sys/fs/cgroup/{}/pids.current", i), "1\n");
    }
    CHECK(system.read("control groups").size() == 1999); // and the root, which has no number here
}

TEST_CASE("parse_lock reads lines of /proc/locks and rejects others") {
    const auto lock = sources::parse_lock("3: -> POSIX  ADVISORY  WRITE 4711 00:24:104560 0 EOF");
    REQUIRE(lock.has_value());
    if (lock) {
        CHECK(lock->kind == "POSIX");
        CHECK(lock->waits);
        CHECK(lock->writes);
        CHECK(lock->pid == 4711);
        CHECK(lock->device == "00:24");
        CHECK(lock->inode == 104560);
    }
    const auto nobodys = sources::parse_lock("1: OFDLCK ADVISORY  READ -1 00:06:1036 0 EOF");
    CHECK((nobodys && !nobodys->pid && !nobodys->writes && !nobodys->waits));
    for (const std::string_view line :
         {"", "1:", "1: POSIX ADVISORY WRITE x 00:24:1 0 EOF", "1: POSIX ADVISORY WRITE 1 00:24",
          "1: POSIX ADVISORY WRITE 1 00:24:x 0", "1: POSIX ADVISORY UNLCK 1 00:24:1 0 EOF",
          "1: ->"}) {
        CHECK_FALSE(sources::parse_lock(line).has_value());
    }
}

TEST_CASE("read_file_locks finds the file behind a lock among those that its owner has open") {
    const FakeSystem system;
    system.write("data/a b.db", "x");
    const auto file = system.path("data/a b.db");
    struct stat info{};
    REQUIRE(::stat(file.c_str(), &info) == 0);
    system.link("proc/7/fd/3", file.string());
    system.link("proc/7/fd/4", "socket:[1]"); // leads nowhere
    const auto line = [&](std::string_view start, std::uint64_t inode) {
        return std::format("{} 00:24:{} 0 EOF\n", start, inode);
    };
    system.write("proc/locks", line("1: POSIX ADVISORY WRITE 7", info.st_ino) +
                                   line("2: POSIX ADVISORY WRITE 7", info.st_ino) + // another part
                                   line("2: -> POSIX ADVISORY WRITE 8", 5) +
                                   line("3: FLOCK ADVISORY READ 77", 5) +
                                   line("4: OFDLCK ADVISORY READ -1", 6));
    const auto path = file.string();
    CHECK(system.read("file locks") ==
          Lines{path + "|kind|POSIX", path + "|locked for writing by|7",
                "inode 5 on 00:24|kind|FLOCK", "inode 5 on 00:24|locked for reading by|77",
                "inode 5 on 00:24|waiting|8", "inode 6 on 00:24|kind|OFDLCK"});
}

TEST_CASE("cron and at say how many jobs they have, and never what a job runs") {
    const FakeSystem system;
    CHECK(system.read("scheduled jobs").empty()); // neither cron nor at: nothing to say
    system.write("etc/crontab", "SHELL=/bin/sh\n0 4 * * * root /usr/bin/secret --token=x\n");
    system.write("etc/cron.d/backup", "# nightly\n30 2 * * * root /usr/bin/backup\n");
    system.write("etc/cron.daily/logrotate", "#!/bin/sh\n");
    system.write("var/spool/cron/anna", "* * * * * private\n");
    system.write("var/spool/at/a0001", "job\n");
    system.write("var/spool/at/.SEQ", "1\n");
    CHECK(system.read("scheduled jobs") ==
          Lines{"/etc/crontab|jobs|1", "/etc/cron.d/backup|jobs|1", "/etc/cron.daily|jobs|1",
                "/var/spool/cron|users with a crontab|anna", "/var/spool/at|jobs|1"});
}

TEST_CASE("Containers are found through conmon, and only their owner's files are read") {
    const FakeSystem system;
    const auto me = std::to_string(::getuid());
    const auto conmon = [&](const std::string& pid, std::string_view id, std::string_view uid,
                            std::string_view bundle) {
        system.write("proc/" + pid + "/comm", "conmon\n");
        system.write("proc/" + pid + "/status",
                     std::format("Name:\tconmon\nUid:\t{0}\t{0}\t{0}\t{0}\n", uid));
        system.write("proc/" + pid + "/cmdline",
                     std::format("conmon\0-c\0{}\0-n\0web\0-b\0{}\0--exit-command-arg\0--root\0"
                                 "--exit-command-arg\0/store\0"sv,
                                 id, bundle));
    };
    system.write("store/abc/config.json",
                 R"({"annotations": {"io.podman.annotations.privileged": "TRUE"},
                     "mounts": [{"type": "bind", "source": "/srv", "destination": "/srv"}],
                     "linux": {"namespaces": [{"type": "pid"},
                                              {"type": "network", "path": "/run/netns/n1"}]}})");
    system.write("store/overlay-containers/containers.json", "[]");
    // Started with --rm: listed apart.
    system.write(
        "store/overlay-containers/volatile-containers.json",
        R"([{"id": "abc", "layer": "own", "image": "f00", "metadata": "{\"image-name\":\"demo:1\"}"}])");
    system.write("store/overlay-layers/layers.json",
                 R"([{"id": "base", "diff-size": 2048}, {"id": "own", "parent": "base"}])");
    conmon("10", "abc", me, "/store/abc");
    system.write("proc/10/cgroup",
                 "0::/user.slice/user@" + me + ".service/app.slice/web.service/supervisor\n");
    // Where Quadlet's generator writes for this user; for root (as in CI), the system's folder.
    system.write((me == "0" ? std::string{"run/systemd"} : "run/user/" + me + "/systemd") +
                     "/generator/web.service",
                 "[Unit]\nSourcePath=/home/demo/.config/containers/systemd/web.container\n");
    conmon("11", "abc", me, "/store/abc");     // podman exec: the same container once more
    conmon("12", "def", "4242", "/store/abc"); // claims files that aren't its own
    system.link("store/link/config.json", "../abc/config.json");
    conmon("13", "ghi", me, "/store/link"); // a symlink in the last place
    system.write("proc/14/comm", "bash\n");
    system.write("proc/15/comm", "pasta.avx2\n");
    system.write("proc/15/cmdline", "pasta\0-t\08080:80\0--netns\0/run/netns/n1\0"sv);
    CHECK(system.read("containers") ==
          Lines{"abc|name|web",
                "abc|user|" + me,
                "abc|image|demo:1",
                "abc|image ID|f00",
                "abc|image layers|1",
                "abc|image size|2048",
                "abc|writes go to|/store/overlay/own/diff",
                "abc|kind|container",
                "abc|unit|web.service",
                "abc|declared in|/home/demo/.config/containers/systemd/web.container",
                "abc|privileged|yes",
                "abc|own namespaces|network, pid",
                "abc|network|pasta",
                "abc|ports from the host|tcp 8080:80",
                "abc|rights|0",
                "abc|seccomp|no",
                "abc|SELinux|none",
                "abc|host folders|/srv → /srv\n",
                "def|name|web",
                "def|user|4242",
                "def|kind|container",
                "ghi|name|web",
                "ghi|user|" + me,
                "ghi|kind|container"});
}

TEST_CASE("Flatpak apps are found in their scope, through their own view of the files") {
    const FakeSystem system;
    const auto me = std::to_string(::getuid());
    const auto process = [&](const std::string& pid, std::string_view scope, std::string_view uid) {
        system.write("proc/" + pid + "/cgroup",
                     std::format("0::/user.slice/app.slice/{}/x\n", scope));
        system.write("proc/" + pid + "/status", std::format("Uid:\t{0}\t{0}\t{0}\t{0}\n", uid));
    };
    const std::string notes =
        "[Application]\nname=org.example.Notes\n[Context]\nfilesystems=home;\n";
    process("10", "app-flatpak-org.example.Notes-1.scope", me); // bwrap: the host's files
    process("11", "app-flatpak-org.example.Notes-1.scope", me);
    system.write("proc/11/root/.flatpak-info", notes);
    process("12", "app-flatpak-org.example.Notes-2.scope", me); // a second window
    system.write("proc/12/root/.flatpak-info", notes);
    process("13", "app-flatpak-org.example.Other-3.scope", "4242"); // not its owner's file
    system.write("proc/13/root/.flatpak-info", "[Application]\nname=org.example.Other\n");
    process("14", "app-gnome-editor-4.scope", me);
    system.write("proc/14/root/.flatpak-info", "[Application]\nname=org.example.Fake\n");
    CHECK(system.read("flatpak apps") ==
          Lines{"org.example.Notes|user|" + me, "org.example.Notes|files|home"});
}
