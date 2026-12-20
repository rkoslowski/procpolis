#include <procpolis/sources/system_root.hpp>

#include "fs_ops.hpp"

#include <fcntl.h>
#include <linux/openat2.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <climits>
#include <cstddef>
#include <cstring>
#include <format>
#include <string_view>
#include <system_error>
#include <utility>

namespace procpolis::sources {

SystemRoot::SystemRoot(const std::filesystem::path& path)
    : root_{::open(path.c_str(), O_PATH | O_DIRECTORY | O_CLOEXEC)} {
    if (!root_) {
        throw std::system_error{common::last_os_error(), path.string()};
    }
}

common::Result<common::UniqueFd> SystemRoot::open(const std::string& path, int flags) const {
    open_how how{};
    how.flags = static_cast<__u64>(flags | O_CLOEXEC);
    how.resolve = RESOLVE_IN_ROOT;
    common::UniqueFd fd{::openat2(root_.get(), path.c_str(), &how, sizeof how)};
    if (!fd) {
        return common::fail_errno();
    }
    return fd;
}

common::Result<std::string> SystemRoot::read(const std::string& path) const {
    return open(path, O_RDONLY).and_then([](const common::UniqueFd& fd) {
        return read_all(fd.get());
    });
}

namespace {

/// Reads `fd` if it is a regular file of `owner` and not larger than `limit` (see read_owned).
common::Result<std::string> read_checked(const common::UniqueFd& fd, std::uint32_t owner,
                                         std::size_t limit) {
    struct stat info{};
    if (::fstat(fd.get(), &info) != 0) {
        return common::fail_errno();
    }
    if (!S_ISREG(info.st_mode)) {
        return std::unexpected{std::make_error_code(std::errc::invalid_argument)};
    }
    if (std::cmp_not_equal(info.st_uid, owner)) {
        return std::unexpected{std::make_error_code(std::errc::operation_not_permitted)};
    }
    if (std::cmp_greater(info.st_size, limit)) {
        return std::unexpected{std::make_error_code(std::errc::file_too_large)};
    }
    return read_all(fd.get());
}

// O_NONBLOCK: a FIFO in its place would otherwise wait for a writer forever.
constexpr int kOwnedFlags = O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_NOCTTY | O_CLOEXEC;

} // namespace

common::Result<std::string> SystemRoot::read_owned(const std::string& path, std::uint32_t owner,
                                                   std::size_t limit) const {
    return open(path, kOwnedFlags).and_then([&](const common::UniqueFd& fd) {
        return read_checked(fd, owner, limit);
    });
}

common::Result<std::string> SystemRoot::read_owned_in(std::string_view pid, const std::string& path,
                                                      std::uint32_t owner,
                                                      std::size_t limit) const {
    const auto process = open(std::format("proc/{}", pid), O_PATH | O_DIRECTORY);
    if (!process) {
        return std::unexpected{process.error()};
    }
    common::UniqueFd fd{::openat(process->get(), ("root/" + path).c_str(), kOwnedFlags)};
    if (!fd) {
        return common::fail_errno();
    }
    return read_checked(fd, owner, limit);
}

std::string SystemRoot::read_word(const std::string& path) const {
    auto text = read(path).value_or("");
    constexpr std::string_view kBlank{" \t\n\0", 4}; // some files end with a NUL
    text.erase(std::min(text.find_last_not_of(kBlank) + 1, text.size()));
    text.erase(0, std::min(text.find_first_not_of(kBlank), text.size()));
    return text;
}

std::vector<std::string> SystemRoot::list(const std::string& path) const {
    return sorted(path, false);
}

std::vector<std::string> SystemRoot::folders(const std::string& path) const {
    return sorted(path, true);
}

std::vector<std::string> SystemRoot::sorted(const std::string& path, bool only_folders) const {
    auto names = open(path, O_RDONLY | O_DIRECTORY)
                     .and_then([&](const common::UniqueFd& fd) {
                         return read_names(fd.get(), only_folders);
                     })
                     .value_or(std::vector<std::string>{});
    // strverscmp compares runs of digits as numbers: hwmon2 comes before hwmon10.
    std::ranges::sort(names, [](const std::string& a, const std::string& b) {
        return ::strverscmp(a.c_str(), b.c_str()) < 0;
    });
    return names;
}

std::string SystemRoot::final_name(const std::string& path) const {
    const auto fd = open(path, O_PATH);
    if (!fd) {
        return {};
    }
    // The kernel knows the path of every open file. readlink on the original path would give only
    // the first step of a chain of links.
    std::array<char, PATH_MAX> target{};
    const auto size = ::readlink(std::format("/proc/self/fd/{}", fd->get()).c_str(), target.data(),
                                 target.size());
    if (size < 0) {
        return {};
    }
    const std::string_view full{target.data(), static_cast<std::size_t>(size)};
    return std::string{full.substr(full.rfind('/') + 1)};
}

} // namespace procpolis::sources
