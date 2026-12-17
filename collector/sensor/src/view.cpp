#include <procpolis/sensor/view.hpp>

#include <procpolis/sensor/rights.hpp>

#include <linux/capability.h>
#include <unistd.h>

#include <cstdint>
#include <format>

namespace procpolis::sensor {

common::Result<void> enter_view_of(std::uint32_t pid) {
    const auto root = std::format("/proc/{}/root", pid);
    if (::chroot(root.c_str()) != 0 || ::chdir("/") != 0) {
        return common::fail_errno();
    }
    return give_up(CAP_SYS_CHROOT);
}

} // namespace procpolis::sensor
