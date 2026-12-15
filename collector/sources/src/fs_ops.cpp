#include "fs_ops.hpp"

#include <dirent.h>
#include <fcntl.h>
#include <linux/openat2.h>
#include <sys/stat.h>
#include <sys/sysmacros.h>

#include <array>
#include <cstddef>
#include <cstring>
#include <string_view>

namespace procpolis::sources {

using common::Result;
using common::UniqueFd;

Result<UniqueFd> open_directory(int base, const std::string& path) {
    // The kernel enforces, for every path component, that the lookup stays below `base`, follows
    // no symlink and crosses no mount. With plain open(), someone who swaps a directory for a
    // symlink at the right moment could lead the collector anywhere.
    open_how how{};
    how.flags = O_RDONLY | O_DIRECTORY | O_CLOEXEC;
    how.resolve = RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV;
    UniqueFd fd{::openat2(base, path.empty() ? "." : path.c_str(), &how, sizeof how)};
    if (!fd) {
        return common::fail_errno();
    }
    return fd;
}

// getdents64 fills a buffer with many entries per call. readdir() wraps the same call, but hides
// the buffer size and returns errors through errno only.
Result<std::vector<std::string>> read_names(int fd) {
    std::vector<std::string> names;
    alignas(dirent64) std::array<char, std::size_t{64} * 1024> buffer{};
    for (;;) {
        const ssize_t filled = ::getdents64(fd, buffer.data(), buffer.size());
        if (filled < 0) {
            return common::fail_errno();
        }
        if (filled == 0) {
            return names;
        }
        std::string_view rest{buffer.data(), static_cast<std::size_t>(filled)};
        while (!rest.empty()) {
            // Records have variable length: a header, then the name with a terminating NUL.
            decltype(dirent64::d_reclen) length{};
            std::memcpy(&length, rest.substr(offsetof(dirent64, d_reclen)).data(), sizeof length);
            std::string_view name = rest.substr(offsetof(dirent64, d_name));
            name = name.substr(0, name.find('\0'));
            if (name != "." && name != "..") {
                names.emplace_back(name);
            }
            rest.remove_prefix(length);
        }
    }
}

// Why statx and not fstatat: it also reports the birth time and the mount, in the same call.
Result<Stat> read_stat(int dir_fd, const std::string& name) {
    struct statx stx{};
    // Look at symlinks themselves, and don't trigger an automount just by looking.
    constexpr int kFlags = AT_SYMLINK_NOFOLLOW | AT_NO_AUTOMOUNT | AT_EMPTY_PATH;
    constexpr unsigned kMask = STATX_BASIC_STATS | STATX_BTIME | STATX_MNT_ID;
    if (::statx(dir_fd, name.c_str(), kFlags, kMask, &stx) != 0) {
        return common::fail_errno();
    }
    constexpr std::int64_t kNanosPerSecond = 1'000'000'000;
    constexpr double kBytesPerBlock = 512; // fixed by the statx ABI, whatever the filesystem uses
    Stat result;
    result.key = {.dev = ::gnu_dev_makedev(stx.stx_dev_major, stx.stx_dev_minor),
                  .ino = stx.stx_ino,
                  .birth_ns = (stx.stx_mask & STATX_BTIME) != 0
                                  ? stx.stx_btime.tv_sec * kNanosPerSecond + stx.stx_btime.tv_nsec
                                  : 0};
    result.meta = {.kind = S_ISDIR(stx.stx_mode) ? proto::EntityKind::Dir : proto::EntityKind::File,
                   .attrs = {},
                   .mode = stx.stx_mode,
                   .uid = stx.stx_uid,
                   .gid = stx.stx_gid,
                   .links = stx.stx_nlink,
                   .size = static_cast<double>(stx.stx_size),
                   .allocated = static_cast<double>(stx.stx_blocks) * kBytesPerBlock,
                   .mtime = static_cast<double>(stx.stx_mtime.tv_sec) +
                            static_cast<double>(stx.stx_mtime.tv_nsec) / 1e9,
                   .inode = static_cast<double>(stx.stx_ino)};
    result.mount_id = stx.stx_mnt_id;
    return result;
}

bool is_permission_error(const std::error_code& error) {
    return error == std::errc::permission_denied || error == std::errc::operation_not_permitted;
}

bool is_gone(const std::error_code& error) {
    return error == std::errc::no_such_file_or_directory || error == std::errc::not_a_directory ||
           error == std::errc::too_many_symbolic_link_levels ||
           error == std::errc::cross_device_link;
}

} // namespace procpolis::sources
