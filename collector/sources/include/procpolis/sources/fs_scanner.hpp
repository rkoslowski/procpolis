#pragma once

#include <procpolis/common/result.hpp>
#include <procpolis/common/unique_fd.hpp>
#include <procpolis/model/observation.hpp>

#include <cstddef>
#include <cstdint>
#include <expected>
#include <filesystem>
#include <functional>
#include <span>
#include <string>
#include <vector>

namespace procpolis::sources {

/// A directory tree the user asked to see. Everything below it is opened relative to `fd`.
struct FsRoot {
    common::UniqueFd fd;
    /// The mount the root lives on. The scan stays on it.
    std::uint64_t mount_id{};
    model::Entry entry;
};

/// Opens the roots. Symlinks in the given paths are resolved once, here. A root inside another
/// root is refused: its directories would belong to two places. Returns a message for the user.
[[nodiscard]] std::expected<std::vector<FsRoot>, std::string>
open_roots(std::span<const std::filesystem::path> paths);

struct ScanStats {
    std::size_t directories{};
    /// Directories that need more permissions than we have.
    std::size_t unreadable{};
    /// Directories that failed with another error, such as an I/O error.
    std::size_t failed{};
};

/// Reads the tree under `root` and hands over one listing per directory, each directory after the
/// listing that names it. Symlinks are never followed and other mounts never entered.
ScanStats scan(const FsRoot& root, const std::function<void(model::Listing)>& on_listing);

} // namespace procpolis::sources
