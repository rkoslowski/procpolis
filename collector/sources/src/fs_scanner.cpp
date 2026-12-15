#include <procpolis/sources/fs_scanner.hpp>

#include <dirent.h>
#include <fcntl.h>
#include <linux/openat2.h>
#include <sys/stat.h>
#include <sys/sysmacros.h>

#include <algorithm>
#include <array>
#include <cstring>
#include <format>
#include <optional>
#include <string_view>
#include <utility>

namespace procpolis::sources {

namespace {

using common::Result;
using common::UniqueFd;
using model::FileKey;

/// Opens a directory below a root. The kernel enforces, for every path component, that the lookup
/// stays below the root, follows no symlink and crosses no mount. With plain open(), someone who
/// swaps a directory for a symlink at the right moment could lead the collector anywhere.
Result<UniqueFd> open_directory(const FsRoot& root, const std::string& relative) {
    open_how how{};
    how.flags = O_RDONLY | O_DIRECTORY | O_CLOEXEC;
    how.resolve = RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV;
    const char* path = relative.empty() ? "." : relative.c_str();
    UniqueFd fd{::openat2(root.fd.get(), path, &how, sizeof how)};
    if (!fd) {
        return common::fail_errno();
    }
    return fd;
}

/// The names in a directory, without "." and "..".
///
/// getdents64 fills a buffer with many entries per call. readdir() wraps the same call, but hides
/// the buffer size and returns errors through errno only.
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

struct Stat {
    FileKey key;
    proto::FsMeta meta;
    std::uint64_t mount_id{};
};

/// Metadata of `name` in the directory `dir_fd`, or of `dir_fd` itself if `name` is empty.
///
/// Why statx and not fstatat: it also reports the birth time and the mount, in the same call.
Result<Stat> read_stat(int dir_fd, const char* name) {
    struct statx stx{};
    // Look at symlinks themselves, and don't trigger an automount just by looking.
    constexpr int kFlags = AT_SYMLINK_NOFOLLOW | AT_NO_AUTOMOUNT | AT_EMPTY_PATH;
    constexpr unsigned kMask = STATX_BASIC_STATS | STATX_BTIME | STATX_MNT_ID;
    if (::statx(dir_fd, name, kFlags, kMask, &stx) != 0) {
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

/// The directory is gone or was replaced since its parent was listed. Normal on a live system.
bool is_gone(const std::error_code& error) {
    return error == std::errc::no_such_file_or_directory || error == std::errc::not_a_directory ||
           error == std::errc::too_many_symbolic_link_levels ||
           error == std::errc::cross_device_link;
}

bool is_within(const std::filesystem::path& inner, const std::filesystem::path& outer) {
    return std::ranges::mismatch(outer, inner).in1 == outer.end();
}

} // namespace

std::expected<std::vector<FsRoot>, std::string>
open_roots(std::span<const std::filesystem::path> paths) {
    std::vector<FsRoot> roots;
    for (const auto& path : paths) {
        std::error_code error;
        const auto resolved = std::filesystem::canonical(path, error);
        if (error) {
            return std::unexpected{std::format("{}: {}", path.string(), error.message())};
        }
        for (const FsRoot& other : roots) {
            if (is_within(resolved, other.entry.name) || is_within(other.entry.name, resolved)) {
                return std::unexpected{std::format("{} and {} overlap; give only the outer one",
                                                   other.entry.name, resolved.string())};
            }
        }
        UniqueFd fd{::open(resolved.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC)};
        if (!fd) {
            return std::unexpected{
                std::format("{}: {}", path.string(), common::last_os_error().message())};
        }
        const auto stat = read_stat(fd.get(), "");
        if (!stat) {
            return std::unexpected{std::format("{}: {}", path.string(), stat.error().message())};
        }
        roots.push_back(
            {.fd = std::move(fd),
             .mount_id = stat->mount_id,
             .entry = {.name = resolved.string(), .key = stat->key, .meta = stat->meta}});
    }
    return roots;
}

ScanStats scan(const FsRoot& root, const std::function<void(model::Listing)>& on_listing) {
    struct Pending {
        FileKey key;
        std::string path; // relative to the root
    };
    ScanStats stats;
    // Breadth first, level by level: the city fills in from the top, and the open descriptors stay
    // at one, where a depth-first walk with openat() needs one per level.
    std::vector<Pending> level{{.key = root.entry.key, .path = ""}};
    while (!level.empty()) {
        std::vector<Pending> next;
        for (const Pending& dir : level) {
            model::Listing listing;
            listing.dir = dir.key;
            const auto fd = open_directory(root, dir.path);
            const auto names = fd ? read_names(fd->get()) : std::unexpected{fd.error()};
            if (!names) {
                if (is_permission_error(names.error())) {
                    ++stats.unreadable;
                    listing.unreadable = true;
                    on_listing(std::move(listing));
                } else if (!is_gone(names.error())) {
                    ++stats.failed;
                }
                continue;
            }
            ++stats.directories;
            listing.entries.reserve(names->size());
            for (const std::string& name : *names) {
                auto stat = read_stat(fd->get(), name.c_str());
                if (!stat) {
                    // A directory with r but without x lists names, yet hides what they are.
                    listing.unreadable |= is_permission_error(stat.error());
                    continue;
                }
                if (stat->meta.kind == proto::EntityKind::Dir) {
                    if (stat->mount_id == root.mount_id) {
                        next.push_back({.key = stat->key,
                                        .path = dir.path.empty() ? name : dir.path + '/' + name});
                    } else {
                        stat->meta.attrs |= proto::FsAttrs::MountPoint;
                    }
                }
                listing.entries.push_back({.name = name, .key = stat->key, .meta = stat->meta});
            }
            stats.unreadable += listing.unreadable ? 1 : 0;
            on_listing(std::move(listing));
        }
        level = std::move(next);
    }
    return stats;
}

} // namespace procpolis::sources
