#pragma once

#include <procpolis/sources/fact_parsers.hpp>
#include <procpolis/sources/system_root.hpp>

#include <optional>
#include <string>

namespace procpolis::sources {

/// Every PCI device: what it is (from udev's hardware database), its driver and the module of
/// that, its IOMMU group, and the bridge it is behind.
void read_pci_devices(const SystemRoot& root, FactList& facts);

/// Every USB device: what it is, the kinds of its interfaces, their drivers and modules, its speed,
/// and the hub it hangs on. Not its serial number, which says who owns it rather than what it is.
void read_usb_devices(const SystemRoot& root, FactList& facts);

/// The size of a block device (its folder in sysfs), in sectors of 512 bytes. Nothing if there is
/// nothing in it: a loop device that nobody uses, or a CD drive without a disc.
[[nodiscard]] std::optional<double> filled_sectors(const SystemRoot& root, const std::string& path);

/// Every block device with something in it: disks, their partitions, what is mapped on top of them
/// (encryption, logical volumes, RAID), zram and loop devices. What each one is, its size, what it
/// is made from, the filesystem on it, and for btrfs the subvolumes that are mounted. A disk also
/// gets its model and the PCI device it hangs on. No SMART data: that needs raw access to the disk.
void read_block_devices(const SystemRoot& root, FactList& facts);

/// Every GPU (/sys/class/drm/cardN): its driver, the PCI device it is, the displays it drives,
/// and, where the driver tells (amdgpu), how busy it is, its memory and its clock. A GPU that
/// sleeps (runtime power management) says only that: reading the rest would wake it up.
void read_gpus(const SystemRoot& root, FactList& facts);

/// The version of the mainboard's firmware and of its embedded controller. Devices tell their own
/// where they are described: disks, USB devices and GPUs.
void read_firmware(const SystemRoot& root, FactList& facts);

} // namespace procpolis::sources
