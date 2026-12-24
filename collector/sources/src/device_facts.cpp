#include "device_facts.hpp"

#include <algorithm>
#include <format>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace procpolis::sources {

namespace {

/// The name of what a link in a device's folder leads to; empty if it has none.
std::string link_name(const SystemRoot& root, const std::string& path) {
    return root.final_name(path);
}

/// "a, b" from the names, each once, in the order they came.
std::string distinct(const std::vector<std::string>& names) {
    std::vector<std::string> seen;
    std::string result;
    for (const auto& name : names) {
        if (name.empty() || std::ranges::contains(seen, name)) {
            continue;
        }
        seen.push_back(name);
        result += result.empty() ? "" : ", ";
        result += name;
    }
    return result;
}

/// The PCI device that a device in sysfs hangs on, however deep: a disk hangs on its NVMe or SATA
/// controller, a USB stick on the USB controller. Empty for virtual devices.
std::string pci_device_above(const SystemRoot& root, std::string path) {
    constexpr int kMostLevels = 16;
    for (int level = 0; level < kMostLevels; ++level) {
        path += "/..";
        const auto name = link_name(root, path);
        if (name.empty() || name == "devices") {
            break;
        }
        if (root.read(std::format("sys/bus/pci/devices/{}/class", name))) {
            return name;
        }
    }
    return {};
}

/// What udev knows about a block device in sysfs.
std::string block_udev(const SystemRoot& root, const std::string& path) {
    return root.read(std::format("run/udev/data/b{}", root.read_word(path + "/dev"))).value_or("");
}

} // namespace

void read_pci_devices(const SystemRoot& root, FactList& facts) {
    const std::string base = "sys/bus/pci/devices";
    for (const auto& address : root.list(base)) {
        const auto path = std::format("{}/{}", base, address);
        const auto udev = root.read(std::format("run/udev/data/+pci:{}", address)).value_or("");
        // Names from the hardware database; without one, the numbers that sysfs has.
        const auto named = [&](std::string_view key, std::string_view file) {
            const auto name = udev_property(udev, key);
            return name.empty() ? root.read_word(std::format("{}/{}", path, file))
                                : std::string{name};
        };
        facts.text(address, "kind", named("ID_PCI_SUBCLASS_FROM_DATABASE", "class"));
        facts.text(address, "class", udev_property(udev, "ID_PCI_CLASS_FROM_DATABASE"));
        facts.text(address, "vendor", named("ID_VENDOR_FROM_DATABASE", "vendor"));
        facts.text(address, "model", named("ID_MODEL_FROM_DATABASE", "device"));
        facts.text(address, "driver", link_name(root, path + "/driver"));
        facts.text(address, "module", link_name(root, path + "/driver/module"));
        facts.text(address, "IOMMU group", link_name(root, path + "/iommu_group"));
        // The folder it is in is the bridge it is behind, if that is a PCI device as well.
        const auto parent = link_name(root, path + "/..");
        if (root.read(std::format("{}/{}/class", base, parent))) {
            facts.text(address, "behind", parent);
        }
    }
}

void read_usb_devices(const SystemRoot& root, FactList& facts) {
    const std::string base = "sys/bus/usb/devices";
    for (const auto& name : root.list(base)) {
        if (name.contains(':')) {
            continue; // an interface of a device: "1-3:1.0"
        }
        const auto path = std::format("{}/{}", base, name);
        const auto udev =
            root.read(std::format("run/udev/data/c{}", root.read_word(path + "/dev"))).value_or("");
        // The device names itself as well, but a stick can call itself anything; the database knows
        // its numbers.
        const auto named = [&](std::string_view key, std::string_view file) {
            const auto found = udev_property(udev, key);
            return found.empty() ? root.read_word(std::format("{}/{}", path, file))
                                 : std::string{found};
        };
        facts.text(name, "vendor", named("ID_VENDOR_FROM_DATABASE", "manufacturer"));
        facts.text(name, "model", named("ID_MODEL_FROM_DATABASE", "product"));
        std::vector<std::string> kinds{
            std::string{usb_class_name(root.read_word(path + "/bDeviceClass"))}};
        std::vector<std::string> drivers;
        std::vector<std::string> modules;
        for (const auto& entry : root.list(path)) {
            if (!entry.starts_with(name + ':')) {
                continue;
            }
            const auto interface = std::format("{}/{}", path, entry);
            kinds.emplace_back(usb_class_name(root.read_word(interface + "/bInterfaceClass")));
            drivers.push_back(link_name(root, interface + "/driver"));
            modules.push_back(link_name(root, interface + "/driver/module"));
        }
        facts.text(name, "kind", distinct(kinds));
        facts.text(name, "driver", distinct(drivers));
        facts.text(name, "module", distinct(modules));
        if (const auto speed = parse_real(root.read_word(path + "/speed"))) {
            facts.number(name, "speed in Mbit/s", *speed);
        }
        // Four digits, "1010" for 10.10. The maker counts them up with the firmware, or never.
        if (const auto release = root.read_word(path + "/bcdDevice");
            release.size() == 4 && !name.starts_with("usb")) {
            facts.text(name, "firmware",
                       std::format("{}.{}",
                                   release.substr(release.front() == '0' ? 1 : 0,
                                                  release.front() == '0' ? 1 : 2),
                                   release.substr(2)));
        }
        const auto removable = root.read_word(path + "/removable");
        if (removable == "removable" || removable == "fixed") {
            facts.text(name, "removable", removable == "removable" ? "yes" : "no");
        }
        if (name.starts_with("usb")) {
            // A root hub: the controller's own, at the top of its tree.
            facts.text(name, "controller", link_name(root, path + "/.."));
        } else {
            // "1-3.2" hangs on "1-3", which hangs on the root hub of bus 1.
            const auto dot = name.rfind('.');
            facts.text(name, "behind",
                       dot != std::string::npos ? name.substr(0, dot)
                                                : "usb" + name.substr(0, name.find('-')));
        }
    }
}

std::optional<double> filled_sectors(const SystemRoot& root, const std::string& path) {
    const auto sectors = parse_real(root.read_word(path + "/size"));
    if (!sectors || *sectors <= 0) {
        return std::nullopt; // an unused loop device
    }
    // The kernel makes up a size of 1 GiB for a CD drive without a disc. Only udev asks the drive.
    if (const auto udev = block_udev(root, path);
        udev_property(udev, "ID_CDROM") == "1" && udev_property(udev, "ID_CDROM_MEDIA").empty()) {
        return std::nullopt;
    }
    return sectors;
}

void read_block_devices(const SystemRoot& root, FactList& facts) {
    const std::string base = "sys/class/block";
    // PID 1's table, because the sensor's own can be a sandbox's view.
    const auto subvolumes = mount_subvolumes(root.read("proc/1/mountinfo").value_or(""));
    for (const auto& name : root.list(base)) {
        const auto path = std::format("{}/{}", base, name);
        const auto sectors = filled_sectors(root, path);
        if (!sectors) {
            continue;
        }
        const bool partition = root.read(path + "/partition").has_value();
        const auto mapper = root.read_word(path + "/dm/name");
        const auto kind = block_kind(name, partition, root.read_word(path + "/dm/uuid"),
                                     root.read_word(path + "/md/level"));
        facts.text(name, "kind", kind);
        constexpr double kSectorBytes = 512; // sysfs counts in these, whatever the disk uses
        facts.number(name, "size", *sectors * kSectorBytes, proto::FactUnit::Bytes);
        // What it is made from: a partition from its disk, the rest from the devices under it.
        facts.text(name, "on",
                   partition ? link_name(root, path + "/..")
                             : distinct(root.list(path + "/slaves")));
        const auto device_file =
            mapper.empty() ? std::format("/dev/{}", name) : std::format("/dev/mapper/{}", mapper);
        if (!mapper.empty()) {
            facts.text(name, "device file", device_file);
        }
        const auto udev = block_udev(root, path);
        facts.text(name, "filesystem", udev_property(udev, "ID_FS_TYPE"));
        std::vector<std::string> mounted;
        for (const auto& subvolume : subvolumes) {
            if (subvolume.source == device_file) {
                mounted.push_back(subvolume.name);
            }
        }
        facts.text(name, "subvolumes", distinct(mounted));
        if (kind == "compressed memory") {
            facts.text(name, "compression", chosen_word(root.read_word(path + "/comp_algorithm")));
        }
        if (kind != "disk") {
            continue;
        }
        facts.text(name, "model", root.read_word(path + "/device/model"));
        const auto firmware = root.read_word(path + "/device/firmware_rev"); // NVMe
        facts.text(name, "firmware",
                   firmware.empty() ? root.read_word(path + "/device/rev") : firmware);
        const auto bus = udev_property(udev, "ID_BUS");
        facts.text(name, "connected by", bus.empty() && name.starts_with("nvme") ? "nvme" : bus);
        facts.text(name, "behind", pci_device_above(root, path));
        const auto rotational = root.read_word(path + "/queue/rotational");
        if (rotational == "0" || rotational == "1") {
            facts.text(name, "medium", rotational == "1" ? "spinning" : "flash");
        }
        if (root.read_word(path + "/removable") == "1") {
            facts.text(name, "removable", "yes");
        }
        if (root.read_word(path + "/ro") == "1") {
            facts.text(name, "read-only", "yes");
        }
    }
}

void read_firmware(const SystemRoot& root, FactList& facts) {
    // What the mainboard tells about itself (DMI). Its serial numbers, next to these, are left out.
    const std::string base = "sys/class/dmi/id/";
    constexpr std::string_view kItem = "System firmware";
    facts.text(kItem, "version", root.read_word(base + "bios_version"));
    facts.text(kItem, "date", root.read_word(base + "bios_date"));
    facts.text(kItem, "vendor", root.read_word(base + "bios_vendor"));
    facts.text(kItem, "embedded controller", root.read_word(base + "ec_firmware_release"));
}

void read_gpus(const SystemRoot& root, FactList& facts) {
    const std::string base = "sys/class/drm";
    const auto names = root.list(base);
    for (const auto& card : names) {
        if (!card.starts_with("card") || card.contains('-')) {
            continue; // "card1-eDP-1" is a connector, "renderD128" another door to the same GPU
        }
        const auto device = std::format("{}/{}/device", base, card);
        facts.text(card, "driver", link_name(root, device + "/driver"));
        // Its PCI address, the item of the same device in the workshop. A virtual GPU
        // (DisplayLink's evdi) is a platform device instead.
        if (link_name(root, device + "/subsystem") == "pci") {
            facts.text(card, "device", link_name(root, device));
        }
        std::vector<std::string> displays;
        for (const auto& connector : names) {
            if (connector.starts_with(card + '-') &&
                root.read_word(std::format("{}/{}/enabled", base, connector)) == "enabled") {
                displays.push_back(connector.substr(card.size() + 1));
            }
        }
        facts.text(card, "displays", distinct(displays));
        const auto power = root.read_word(device + "/power/runtime_status");
        facts.text(card, "power", power);
        if (power == "suspended") {
            continue;
        }
        const auto amount = [&](std::string_view key, const std::string& file,
                                proto::FactUnit unit) {
            if (const auto value = parse_real(root.read_word(std::format("{}/{}", device, file)))) {
                facts.number(card, key, *value, unit);
            }
        };
        amount("busy", "gpu_busy_percent", proto::FactUnit::Percent);
        amount("video busy", "vcn_busy_percent", proto::FactUnit::Percent);
        amount("memory", "mem_info_vram_total", proto::FactUnit::Bytes);
        amount("memory used", "mem_info_vram_used", proto::FactUnit::Bytes);
        amount("mapped RAM", "mem_info_gtt_total", proto::FactUnit::Bytes);
        amount("mapped RAM used", "mem_info_gtt_used", proto::FactUnit::Bytes);
        facts.text(card, "firmware", root.read_word(device + "/vbios_version"));
        if (const auto clock = current_clock(root.read(device + "/pp_dpm_sclk").value_or(""))) {
            facts.number(card, "clock", *clock, proto::FactUnit::Hertz);
        }
    }
}

} // namespace procpolis::sources
