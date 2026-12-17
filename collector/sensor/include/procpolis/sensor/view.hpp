#pragma once

#include <procpolis/common/result.hpp>

#include <cstdint>

namespace procpolis::sensor {

/// From now on, sees the files of the system as the process `pid` sees them.
///
/// systemd gives a service mounts of its own: /tmp is empty, and everything is read-only. A city
/// built from that would be wrong. /proc/PID/root leads to the files as another process has them,
/// past our own mounts, and chroot() makes it the beginning of every path, also of those inside
/// symbolic links.
///
/// The price: those mounts don't protect anything from us any more. What does is that our user owns
/// nothing and has no right to write, and the filter for system calls.
///
/// Needs CAP_SYS_CHROOT, and CAP_SYS_PTRACE to look into the other process. The first one is given
/// up at once.
[[nodiscard]] common::Result<void> enter_view_of(std::uint32_t pid);

} // namespace procpolis::sensor
