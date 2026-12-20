#pragma once

#include <procpolis/sources/facts.hpp>

// The readers about the kernel, its protection and the images it was started from.

namespace procpolis::sources {

void read_kernel(const SystemRoot& root, FactList& facts);
void read_kernel_config(const SystemRoot& root, FactList& facts);
void read_livepatches(const SystemRoot& root, FactList& facts);
void read_security(const SystemRoot& root, FactList& facts);
void read_security_modules(const SystemRoot& root, FactList& facts);
void read_vulnerabilities(const SystemRoot& root, FactList& facts);
void read_modules(const SystemRoot& root, FactList& facts);
void read_images(const SystemRoot& root, FactList& facts);
void read_boot_entries(const SystemRoot& root, FactList& facts);
/// Reports of crashes that the kernel saved in pstore: still there, or kept by systemd-pstore.
void read_kernel_crashes(const SystemRoot& root, FactList& facts);

} // namespace procpolis::sources
