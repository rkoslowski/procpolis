#pragma once

#include <procpolis/common/result.hpp>

#include <cstddef>
#include <filesystem>
#include <functional>
#include <string>
#include <string_view>
#include <unordered_map>

namespace procpolis::server {

struct StaticFile {
    std::string_view content_type;
    std::string body;
};

/// The web app, read into memory once at startup.
///
/// Why in memory instead of reading from disk per request: a request path is only ever a key
/// into a fixed map, so path traversal (`/../../etc/passwd`, `%2e%2e`, symlinks) has nothing to
/// reach, and after startup the server never opens a file again, which suits Landlock in M3.
/// The alternative, resolving request paths against the directory on every request, is the
/// classic place for traversal bugs. The cost is memory: a Vite build is about 1 MB.
class StaticFiles {
public:
    struct Limits {
        std::size_t max_files = 1000;
        std::size_t max_file_bytes = std::size_t{16} << 20U;
        std::size_t max_total_bytes = std::size_t{64} << 20U;
    };

    StaticFiles() = default;

    /// Loads every regular file below `root`. Skips symlinks and hidden files (names starting
    /// with a dot). Fails if a limit is exceeded or a file can't be read.
    [[nodiscard]] static common::Result<StaticFiles> load(const std::filesystem::path& root,
                                                          Limits limits);
    [[nodiscard]] static common::Result<StaticFiles> load(const std::filesystem::path& root) {
        return load(root, Limits{});
    }

    /// Looks up a request target such as `/assets/index-abc.js?v=1`. `/` means `/index.html`.
    /// The query string is ignored. Returns nullptr if there is no such file.
    [[nodiscard]] const StaticFile* find(std::string_view target) const;

    [[nodiscard]] std::size_t size() const noexcept { return files_.size(); }

private:
    // Transparent hashing lets find() look up a string_view without building a std::string.
    struct Hash {
        using is_transparent = void;
        std::size_t operator()(std::string_view key) const noexcept {
            return std::hash<std::string_view>{}(key);
        }
    };

    std::unordered_map<std::string, StaticFile, Hash, std::equal_to<>> files_;
};

} // namespace procpolis::server
