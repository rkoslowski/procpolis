#pragma once

#include <procpolis/common/result.hpp>
#include <procpolis/common/unique_fd.hpp>

#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

namespace procpolis::sources {

/// The directory below which /proc, /sys and /usr are looked for: "/", or a made-up system in a
/// test.
///
/// Every path is opened with RESOLVE_IN_ROOT, which treats this directory like chroot() does, but
/// for one call and without privileges. /sys is full of symlinks, and even an absolute one then
/// stays inside. The alternative, joining strings, follows such a link out of the test and into the
/// real /sys.
class SystemRoot {
public:
    /// Throws std::system_error if the directory can't be opened.
    explicit SystemRoot(const std::filesystem::path& path = "/");

    /// Opens a file or directory for reading.
    [[nodiscard]] common::Result<common::UniqueFd> open(const std::string& path, int flags) const;

    /// The contents of a file.
    [[nodiscard]] common::Result<std::string> read(const std::string& path) const;

    /// The contents of a regular file that belongs to `owner`, at most `limit` bytes. For paths
    /// that a process names, such as a container's files on the command line of conmon: the sensor
    /// must not read for a user what that user couldn't read anyway. A symlink as the last part
    /// fails (ELOOP), another owner with EPERM, a larger file with EFBIG.
    [[nodiscard]] common::Result<std::string>
    read_owned(const std::string& path, std::uint32_t owner, std::size_t limit) const;
    /// The same for a file as process `pid` sees it, below its root directory (/proc/PID/root).
    /// That is a magic link, which RESOLVE_IN_ROOT refuses: so /proc/PID is opened in this root,
    /// and the rest from there with openat(), which follows it into the process's view.
    [[nodiscard]] common::Result<std::string> read_owned_in(std::string_view pid,
                                                            const std::string& path,
                                                            std::uint32_t owner,
                                                            std::size_t limit) const;
    /// The contents without blanks and line breaks around them. Empty if the file can't be read:
    /// the usual reason is that this kernel or machine doesn't have it.
    [[nodiscard]] std::string read_word(const std::string& path) const;

    /// The names in a directory, sorted so that 2 comes before 10. Empty if it can't be read.
    [[nodiscard]] std::vector<std::string> list(const std::string& path) const;

    /// The same, but only the directories.
    [[nodiscard]] std::vector<std::string> folders(const std::string& path) const;

    /// The name of the file or directory that a path leads to in the end. Empty if there is none.
    [[nodiscard]] std::string final_name(const std::string& path) const;

private:
    [[nodiscard]] std::vector<std::string> sorted(const std::string& path, bool only_folders) const;

    common::UniqueFd root_;
};

} // namespace procpolis::sources
