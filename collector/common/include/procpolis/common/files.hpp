#pragma once

#include <procpolis/common/result.hpp>
#include <procpolis/common/unique_fd.hpp>

#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <span>
#include <string_view>

namespace procpolis::common {

/// Writes `content` to `path` so that only the owner can read it (mode 0600).
///
/// Creates the parent directory with mode 0700 if it is missing. Refuses to follow a symlink at
/// `path` (O_NOFOLLOW), so nobody can redirect the secret into a file of their choosing.
[[nodiscard]] Result<void> write_private_file(const std::filesystem::path& path,
                                              std::string_view content);

/// Creates a new file that only the owner can read (mode 0600), and its parent directory (mode
/// 0700) if it is missing. Fails with EEXIST if there is anything at `path`, even a dangling
/// symlink, so it never overwrites and is never redirected.
[[nodiscard]] Result<UniqueFd> create_private_file(const std::filesystem::path& path);

/// Writes everything, however many calls it takes.
[[nodiscard]] Result<void> write_all(int fd, std::span<const std::uint8_t> bytes);

/// A file mapped into memory, read-only. The kernel loads only the parts that are read, so even a
/// large file opens at once. The alternative, read() into a buffer, needs the whole file in memory.
///
/// If another program truncates the file, touching the lost part ends this process with SIGBUS. So
/// this is for command-line tools, not for the server.
class MappedFile {
public:
    [[nodiscard]] static Result<MappedFile> open(const std::filesystem::path& path);

    ~MappedFile();
    MappedFile(MappedFile&& other) noexcept;
    MappedFile& operator=(MappedFile&& other) noexcept;
    MappedFile(const MappedFile&) = delete;
    MappedFile& operator=(const MappedFile&) = delete;

    [[nodiscard]] std::span<const std::uint8_t> bytes() const noexcept { return bytes_; }

private:
    explicit MappedFile(std::span<const std::uint8_t> bytes) noexcept : bytes_{bytes} {}

    /// Empty if the file is: mmap refuses a length of 0.
    std::span<const std::uint8_t> bytes_;
};

} // namespace procpolis::common
