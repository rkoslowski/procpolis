#include <procpolis/sensor/view.hpp>

#include <linux/capability.h>
#include <sys/syscall.h>
#include <unistd.h>

#include <array>
#include <cstdint>
#include <format>

namespace procpolis::sensor {

namespace {

/// Removes a capability from this thread for good, and from all that it starts.
common::Result<void> drop(unsigned capability) {
    // libcap would do this, for the price of another library in the one program with rights.
    __user_cap_header_struct header{.version = _LINUX_CAPABILITY_VERSION_3, .pid = 0};
    std::array<__user_cap_data_struct, _LINUX_CAPABILITY_U32S_3> sets{};
    // NOLINTNEXTLINE(*-vararg): glibc has no wrapper
    if (::syscall(SYS_capget, &header, sets.data()) != 0) {
        return common::fail_errno();
    }
    auto& [effective, permitted, inheritable] = sets.at(CAP_TO_INDEX(capability));
    const std::uint32_t keep = ~CAP_TO_MASK(capability);
    effective &= keep;
    permitted &= keep;
    inheritable &= keep; // the kernel also takes it out of the ambient set
    // NOLINTNEXTLINE(*-vararg)
    if (::syscall(SYS_capset, &header, sets.data()) != 0) {
        return common::fail_errno();
    }
    return {};
}

} // namespace

common::Result<void> enter_view_of(std::uint32_t pid) {
    const auto root = std::format("/proc/{}/root", pid);
    if (::chroot(root.c_str()) != 0 || ::chdir("/") != 0) {
        return common::fail_errno();
    }
    return drop(CAP_SYS_CHROOT);
}

} // namespace procpolis::sensor
