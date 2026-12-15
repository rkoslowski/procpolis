#include <procpolis/server/http_policy.hpp>
#include <procpolis/server/static_files.hpp>

#include <procpolis/common/unique_fd.hpp>

#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <cerrno>
#include <cstddef>
#include <iterator>
#include <string>
#include <system_error>

namespace procpolis::server {

namespace {

using common::Result;
using common::UniqueFd;

std::unexpected<std::error_code> fail(std::errc code) {
    return std::unexpected{std::make_error_code(code)};
}

/// Reads a whole regular file, refusing symlinks and anything larger than `max_bytes`.
Result<std::string> read_file(const std::filesystem::path& path, std::size_t max_bytes) {
    UniqueFd fd{::open(path.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC)};
    if (!fd) {
        return common::fail_errno();
    }
    struct stat st{};
    if (::fstat(fd.get(), &st) != 0) {
        return common::fail_errno();
    }
    if (!S_ISREG(st.st_mode)) {
        return fail(std::errc::invalid_argument);
    }
    const auto size = static_cast<std::size_t>(st.st_size);
    if (size > max_bytes) {
        return fail(std::errc::file_too_large);
    }

    std::string content(size, '\0');
    std::size_t filled = 0;
    while (filled < size) {
        const ssize_t n =
            ::read(fd.get(), std::next(content.data(), static_cast<std::ptrdiff_t>(filled)),
                   size - filled);
        if (n < 0) {
            if (errno == EINTR) {
                continue;
            }
            return common::fail_errno();
        }
        if (n == 0) {
            break; // The file shrank while we read it; keep what we got.
        }
        filled += static_cast<std::size_t>(n);
    }
    content.resize(filled);
    return content;
}

bool is_hidden(const std::filesystem::path& relative) {
    for (const auto& part : relative) {
        if (part.native().starts_with('.')) {
            return true;
        }
    }
    return false;
}

} // namespace

Result<StaticFiles> StaticFiles::load(const std::filesystem::path& root, Limits limits) {
    std::error_code ec;
    // Default options: symlinked directories are not followed, so the walk stays inside `root`.
    std::filesystem::recursive_directory_iterator it{root, ec};
    if (ec) {
        return std::unexpected{ec};
    }

    StaticFiles result;
    std::size_t total = 0;
    for (const std::filesystem::recursive_directory_iterator end; it != end; it.increment(ec)) {
        if (ec) {
            return std::unexpected{ec};
        }
        const auto& entry = *it;
        const auto relative = entry.path().lexically_relative(root);
        if (is_hidden(relative)) {
            if (entry.is_directory(ec)) {
                it.disable_recursion_pending();
            }
            continue;
        }
        // symlink_status: look at the entry itself, never at what a symlink points to.
        if (!std::filesystem::is_regular_file(entry.symlink_status(ec))) {
            continue;
        }
        if (result.files_.size() == limits.max_files) {
            return fail(std::errc::value_too_large);
        }
        auto content = read_file(entry.path(), limits.max_file_bytes);
        if (!content) {
            return std::unexpected{content.error()};
        }
        total += content->size();
        if (total > limits.max_total_bytes) {
            return fail(std::errc::file_too_large);
        }
        auto key = "/" + relative.generic_string();
        const auto type = content_type_for(key);
        result.files_.insert_or_assign(
            std::move(key), StaticFile{.content_type = type, .body = std::move(*content)});
    }
    return result;
}

const StaticFile* StaticFiles::find(std::string_view target) const {
    target = target.substr(0, target.find('?'));
    if (target == "/") {
        target = "/index.html";
    }
    const auto it = files_.find(target);
    return it == files_.end() ? nullptr : &it->second;
}

} // namespace procpolis::server
