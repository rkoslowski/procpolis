#include <procpolis/server/confinement.hpp>

#include <procpolis/common/log.hpp>
#include <procpolis/common/unique_fd.hpp>

#include <fcntl.h>
#include <linux/landlock.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <unistd.h>

#include <cstddef>
#include <cstdint>

namespace procpolis::server {

namespace {

// glibc has no wrappers for Landlock. NOLINTBEGIN(*-vararg)

int create_ruleset(const landlock_ruleset_attr* attributes, std::size_t size, std::uint32_t flags) {
    return static_cast<int>(::syscall(SYS_landlock_create_ruleset, attributes, size, flags));
}

int add_rule(int ruleset, const landlock_path_beneath_attr& rule) {
    return static_cast<int>(
        ::syscall(SYS_landlock_add_rule, ruleset, LANDLOCK_RULE_PATH_BENEATH, &rule, 0));
}

int restrict_self(int ruleset) {
    return static_cast<int>(::syscall(SYS_landlock_restrict_self, ruleset, 0));
}

// NOLINTEND(*-vararg)

/// Everything that can be forbidden, as far as this version of Landlock knows it. A ruleset that
/// names a right the kernel doesn't know is refused as a whole.
landlock_ruleset_attr everything(int version) {
    constexpr int kTruncate = 3;
    constexpr int kNetwork = 4;
    constexpr int kDevices = 5;
    constexpr int kScopes = 6;
    landlock_ruleset_attr rights{};
    rights.handled_access_fs = (LANDLOCK_ACCESS_FS_MAKE_SYM << 1U) - 1; // the first 13
    if (version >= 2) {
        rights.handled_access_fs |= LANDLOCK_ACCESS_FS_REFER;
    }
    if (version >= kTruncate) {
        rights.handled_access_fs |= LANDLOCK_ACCESS_FS_TRUNCATE;
    }
    if (version >= kNetwork) {
        rights.handled_access_net = LANDLOCK_ACCESS_NET_BIND_TCP | LANDLOCK_ACCESS_NET_CONNECT_TCP;
    }
    if (version >= kDevices) {
        rights.handled_access_fs |= LANDLOCK_ACCESS_FS_IOCTL_DEV;
    }
    if (version >= kScopes) {
        rights.scoped = LANDLOCK_SCOPE_ABSTRACT_UNIX_SOCKET | LANDLOCK_SCOPE_SIGNAL;
    }
    return rights;
}

} // namespace

common::Result<void> confine(const std::optional<std::filesystem::path>& deletable_in) {
    // Landlock requires the first one. NOLINTNEXTLINE(*-vararg)
    if (::prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0 || ::prctl(PR_SET_DUMPABLE, 0) != 0) {
        return common::fail_errno();
    }
    const int version = create_ruleset(nullptr, 0, LANDLOCK_CREATE_RULESET_VERSION);
    if (version < 1) {
        common::log_info("this kernel has no Landlock: the server keeps its access to your files");
        return {};
    }
    const landlock_ruleset_attr rights = everything(version);
    const common::UniqueFd ruleset{create_ruleset(&rights, sizeof rights, 0)};
    if (!ruleset) {
        return common::fail_errno();
    }
    if (deletable_in) {
        const common::UniqueFd dir{::open(deletable_in->c_str(), O_PATH | O_DIRECTORY | O_CLOEXEC)};
        if (!dir) {
            return common::fail_errno();
        }
        landlock_path_beneath_attr rule{};
        rule.allowed_access = LANDLOCK_ACCESS_FS_REMOVE_FILE;
        rule.parent_fd = dir.get();
        if (add_rule(ruleset.get(), rule) != 0) {
            return common::fail_errno();
        }
    }
    if (restrict_self(ruleset.get()) != 0) {
        return common::fail_errno();
    }
    return {};
}

} // namespace procpolis::server
