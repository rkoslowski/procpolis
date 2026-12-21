#pragma once

// The system calls behind the filesystem source, as functions that return std::expected.

#include <procpolis/common/result.hpp>
#include <procpolis/common/unique_fd.hpp>
#include <procpolis/model/observation.hpp>
#include <procpolis/sources/system_root.hpp>

#include <sys/stat.h>

#include <cstdint>
#include <optional>
#include <string>
#include <system_error>
#include <vector>

namespace procpolis::sources {

/// What identifies the inode that statx() described, if it was asked for STATX_BTIME.
[[nodiscard]] model::FileKey key_of(const struct statx& stx);

/// Identifies the file at `path`, if it has this inode. If not, it is another file than the one
/// that is meant: a container has others at the same paths, and files are replaced.
[[nodiscard]] std::optional<model::FileKey> find_file(const SystemRoot& root,
                                                      const std::string& path, std::uint64_t inode);

struct Stat {
    model::FileKey key;
    proto::FsMeta meta;
    std::uint64_t mount_id{};
};

/// Opens the directory `path` below `base` ("" is `base` itself) without leaving `base`.
[[nodiscard]] common::Result<common::UniqueFd> open_directory(int base, const std::string& path);

/// The names in an open directory, without "." and "..". `only_folders` leaves out everything else,
/// and also folders on filesystems that don't say what a name is. /proc and /sys do.
[[nodiscard]] common::Result<std::vector<std::string>> read_names(int fd,
                                                                  bool only_folders = false);

/// Everything that is left to read. Files in /proc and /sys don't know their size, so this reads
/// until there is nothing more. Fails with EFBIG beyond a size that none of them has.
[[nodiscard]] common::Result<std::string> read_all(int fd);

/// Metadata of `name` in the directory `dir_fd`, or of `dir_fd` itself if `name` is empty.
[[nodiscard]] common::Result<Stat> read_stat(int dir_fd, const std::string& name);

[[nodiscard]] bool is_permission_error(const std::error_code& error);

/// The name is gone, or stands for something else by now. Normal on a live system.
[[nodiscard]] bool is_gone(const std::error_code& error);

} // namespace procpolis::sources
