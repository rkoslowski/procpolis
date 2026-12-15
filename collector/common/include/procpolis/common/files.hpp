#pragma once

#include <procpolis/common/result.hpp>

#include <filesystem>
#include <string_view>

namespace procpolis::common {

/// Writes `content` to `path` so that only the owner can read it (mode 0600).
///
/// Creates the parent directory with mode 0700 if it is missing. Refuses to follow a symlink at
/// `path` (O_NOFOLLOW), so nobody can redirect the secret into a file of their choosing.
[[nodiscard]] Result<void> write_private_file(const std::filesystem::path& path,
                                              std::string_view content);

} // namespace procpolis::common
