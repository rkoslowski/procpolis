#include "fs_ops.hpp"

#include <procpolis/sources/capabilities.hpp>

#include <dirent.h>
#include <fcntl.h>
#include <linux/openat2.h>
#include <linux/xattr.h>
#include <sys/stat.h>
#include <sys/sysmacros.h>
#include <sys/xattr.h>
#include <unistd.h>

#include <array>
#include <climits>
#include <cstddef>
#include <cstring>
#include <format>
#include <string_view>

namespace procpolis::sources {

using common::Result;
using common::UniqueFd;

namespace {

proto::FsAttrs attributes(std::uint64_t flags) {
    proto::FsAttrs attrs{};
    if ((flags & STATX_ATTR_IMMUTABLE) != 0) {
        attrs |= proto::FsAttrs::Immutable;
    }
    if ((flags & STATX_ATTR_APPEND) != 0) {
        attrs |= proto::FsAttrs::AppendOnly;
    }
    return attrs;
}

/// Where the symlink points, as it is written in the link. Empty if the link is gone by now.
std::string read_target(int dir_fd, const std::string& name) {
    std::array<char, PATH_MAX> buffer{};
    const ssize_t length = ::readlinkat(dir_fd, name.c_str(), buffer.data(), buffer.size());
    return {buffer.data(), static_cast<std::size_t>(length < 0 ? 0 : length)};
}

/// Only whether the target exists: the collector never enters it. A target that may not be looked
/// at doesn't count as missing. shortcut: a target on a dead network mount blocks the scan until
/// that mount times out; when someone has one, look only at targets on local filesystems.
bool is_broken(int dir_fd, const std::string& name) {
    struct stat target{};
    return ::fstatat(dir_fd, name.c_str(), &target, AT_NO_AUTOMOUNT) != 0 &&
           is_gone(common::last_os_error());
}

// Through our own descriptor, like the inotify watches: there is no fgetxattr for a name in a
// directory, except for getxattrat, which needs Linux 6.13.
proto::Capabilities read_capabilities(int dir_fd, const std::string& name) {
    const auto path = std::format("/proc/self/fd/{}/{}", dir_fd, name);
    std::array<char, 64> buffer{}; // more than any version of the attribute needs
    const ssize_t length = ::lgetxattr(path.c_str(), XATTR_NAME_CAPS, buffer.data(), buffer.size());
    if (length <= 0) {
        return {}; // almost always ENODATA: the file has none
    }
    return parse_capabilities({buffer.data(), static_cast<std::size_t>(length)})
        .value_or(proto::Capabilities{});
}

} // namespace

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
Result<std::vector<std::string>> read_names(int fd, bool only_folders) {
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
            const auto type = static_cast<unsigned char>(rest.at(offsetof(dirent64, d_type)));
            if (name != "." && name != ".." && (!only_folders || type == DT_DIR)) {
                names.emplace_back(name);
            }
            rest.remove_prefix(length);
        }
    }
}

// Why statx and not fstatat: it also reports the birth time, the mount and the chattr flags, in the
// same call. Without it, the flags take an open() and an ioctl for every file.
Result<std::string> read_all(int fd) {
    constexpr std::size_t kLimit = std::size_t{16} << 20U; // 100,000 mounts fit
    std::string text;
    std::array<char, std::size_t{16} * 1024> buffer{};
    for (;;) {
        const ssize_t count = ::read(fd, buffer.data(), buffer.size());
        if (count < 0) {
            return common::fail_errno();
        }
        if (count == 0) {
            return text;
        }
        text.append(buffer.data(), static_cast<std::size_t>(count));
        if (text.size() > kLimit) {
            return std::unexpected{std::make_error_code(std::errc::file_too_large)};
        }
    }
}

model::FileKey key_of(const struct statx& stx) {
    constexpr std::int64_t kNanosPerSecond = 1'000'000'000;
    return {.dev = ::gnu_dev_makedev(stx.stx_dev_major, stx.stx_dev_minor),
            .ino = stx.stx_ino,
            .birth_ns = (stx.stx_mask & STATX_BTIME) != 0
                            ? stx.stx_btime.tv_sec * kNanosPerSecond + stx.stx_btime.tv_nsec
                            : 0};
}

Result<Stat> read_stat(int dir_fd, const std::string& name) {
    struct statx stx{};
    // Look at symlinks themselves, and don't trigger an automount just by looking.
    constexpr int kFlags = AT_SYMLINK_NOFOLLOW | AT_NO_AUTOMOUNT | AT_EMPTY_PATH;
    constexpr unsigned kMask = STATX_BASIC_STATS | STATX_BTIME | STATX_MNT_ID;
    if (::statx(dir_fd, name.c_str(), kFlags, kMask, &stx) != 0) {
        return common::fail_errno();
    }
    constexpr double kBytesPerBlock = 512; // fixed by the statx ABI, whatever the filesystem uses
    Stat result;
    result.key = key_of(stx);
    result.meta = {.kind = S_ISDIR(stx.stx_mode) ? proto::EntityKind::Dir : proto::EntityKind::File,
                   .attrs = attributes(stx.stx_attributes),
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
    constexpr unsigned kAnyExecute = S_IXUSR | S_IXGRP | S_IXOTH;
    if (S_ISLNK(stx.stx_mode)) {
        result.meta.target = read_target(dir_fd, name);
        if (is_broken(dir_fd, name)) {
            result.meta.attrs |= proto::FsAttrs::BrokenLink;
        }
    } else if (S_ISREG(stx.stx_mode) && (stx.stx_mode & kAnyExecute) != 0) {
        // Only for what can be executed, where capabilities mean something.
        result.meta.capabilities = read_capabilities(dir_fd, name);
    }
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
