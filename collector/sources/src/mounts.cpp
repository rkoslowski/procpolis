#include <procpolis/sources/mounts.hpp>

#include "fs_ops.hpp"

#include <procpolis/common/log.hpp>
#include <procpolis/common/parse.hpp>
#include <procpolis/common/result.hpp>

#include <boost/asio/posix/stream_descriptor.hpp>
#include <boost/asio/steady_timer.hpp>
#include <boost/asio/this_coro.hpp>
#include <boost/asio/use_awaitable.hpp>

#include <fcntl.h>
#include <sys/statvfs.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <cstdint>
#include <optional>
#include <string>
#include <system_error>
#include <utility>

namespace procpolis::sources {

namespace asio = boost::asio;

namespace {

constexpr const char* kMountInfo = "/proc/self/mountinfo";

/// How often free space is read again. The kernel doesn't report when it changes.
constexpr std::chrono::seconds kUsageInterval{10};

constexpr bool is_octal(char c) {
    return c >= '0' && c <= '7';
}

/// Undoes the kernel's escaping: a space, tab, newline or backslash in a path is written as a
/// backslash and three octal digits, because spaces separate the fields.
std::string unescape(std::string_view field) {
    std::string result;
    result.reserve(field.size());
    while (!field.empty()) {
        if (field.size() >= 4 && field[0] == '\\' &&
            std::ranges::all_of(field.substr(1, 3), is_octal)) {
            const int value = (field[1] - '0') * 64 + (field[2] - '0') * 8 + (field[3] - '0');
            result += static_cast<char>(value);
            field.remove_prefix(4);
        } else {
            result += field.front();
            field.remove_prefix(1);
        }
    }
    return result;
}

bool is_read_only(std::string_view options) {
    return options == "ro" || options.starts_with("ro,");
}

std::optional<proto::MountEntry> parse_line(std::string_view line) {
    const auto next = [&line] {
        const auto end = std::min(line.find(' '), line.size());
        const auto field = line.substr(0, end);
        line.remove_prefix(std::min(end + 1, line.size()));
        return field;
    };
    // 47 50 0:36 /subdir /etc rw,relatime shared:2 - btrfs /dev/nvme0n1p3 rw,ssd
    const auto id = common::parse_decimal<std::uint32_t>(next());
    const auto parent = common::parse_decimal<std::uint32_t>(next());
    next(); // device number
    proto::MountEntry mount;
    mount.root = unescape(next());
    mount.point = unescape(next());
    mount.options = next();
    // Any number of optional fields, such as shared:2, up to a lone dash.
    while (!line.empty() && next() != "-") {
    }
    mount.fs_type = unescape(next());
    mount.source = unescape(next());
    if (!id || !parent || !mount.point.starts_with('/') || mount.fs_type.empty()) {
        return std::nullopt;
    }
    mount.id = *id;
    mount.parent = *parent;
    // What is left of the line are the options of the filesystem. Either can be read-only.
    mount.fs_read_only = is_read_only(line);
    mount.read_only = is_read_only(mount.options) || mount.fs_read_only;
    return mount;
}

/// Whether statvfs is sure to answer. A network or FUSE filesystem asks a server or a program, and
/// the call hangs for as long as that doesn't reply. So this names the safe kinds, not the others:
/// a type that is missing here costs a number, not the whole source.
bool answers_at_once(const proto::MountEntry& mount) {
    return mount.fs_type == "tmpfs" || mount.fs_type == "devtmpfs" || mount.fs_type == "overlay" ||
           (mount.source.starts_with("/dev/") && !mount.fs_type.starts_with("fuse"));
}

void add_usage(proto::MountEntry& mount) {
    if (!answers_at_once(mount)) {
        return;
    }
    // O_PATH only names the place: it needs no read permission and triggers no automount.
    const common::UniqueFd fd{::open(mount.point.c_str(), O_PATH | O_CLOEXEC)};
    if (!fd) {
        return;
    }
    // Another mount can cover this one, and then the path leads there.
    const auto stat = read_stat(fd.get(), "");
    struct statvfs usage{};
    if (!stat || stat->mount_id != mount.id || ::fstatvfs(fd.get(), &usage) != 0) {
        return;
    }
    const auto unit = static_cast<double>(usage.f_frsize);
    mount.total = static_cast<double>(usage.f_blocks) * unit;
    mount.free = static_cast<double>(usage.f_bfree) * unit;
    mount.available = static_cast<double>(usage.f_bavail) * unit;
}

common::Result<std::string> read_all(const char* path) {
    const common::UniqueFd fd{::open(path, O_RDONLY | O_CLOEXEC)};
    if (!fd) {
        return common::fail_errno();
    }
    std::string text;
    std::array<char, std::size_t{16} * 1024> buffer{};
    for (;;) {
        const ssize_t count = ::read(fd.get(), buffer.data(), buffer.size());
        if (count < 0) {
            return common::fail_errno();
        }
        if (count == 0) {
            return text;
        }
        text.append(buffer.data(), static_cast<std::size_t>(count));
    }
}

} // namespace

std::vector<proto::MountEntry> parse_mountinfo(std::string_view text) {
    std::vector<proto::MountEntry> mounts;
    while (!text.empty()) {
        const auto end = std::min(text.find('\n'), text.size());
        if (auto mount = parse_line(text.substr(0, end))) {
            mounts.push_back(std::move(*mount));
        }
        text.remove_prefix(std::min(end + 1, text.size()));
    }
    return mounts;
}

MountSource::MountSource(Sink sink)
    : sink_{std::move(sink)}, changes_{::open(kMountInfo, O_RDONLY | O_CLOEXEC)} {
    if (!changes_) {
        throw std::system_error{common::last_os_error(), kMountInfo};
    }
}

void MountSource::read() {
    const auto text = read_all(kMountInfo);
    if (!text) {
        common::log_error("cannot read the mount table: {}", text.error().message());
        return;
    }
    model::Batch batch;
    batch.mounts = parse_mountinfo(*text);
    std::ranges::for_each(*batch.mounts, add_usage);
    sink_(std::move(batch));
}

asio::awaitable<void> MountSource::follow() {
    const auto executor = co_await asio::this_coro::executor;
    asio::posix::stream_descriptor stream{executor, changes_.release()};
    for (;;) {
        // The kernel signals a changed mount table as an error condition (POLLERR | POLLPRI), not
        // as data to read. That is why this waits for wait_error.
        co_await stream.async_wait(asio::posix::stream_descriptor::wait_error, asio::use_awaitable);
        read();
    }
}

asio::awaitable<void> MountSource::refresh() {
    asio::steady_timer timer{co_await asio::this_coro::executor};
    for (;;) {
        timer.expires_after(kUsageInterval);
        co_await timer.async_wait(asio::use_awaitable);
        read();
    }
}

} // namespace procpolis::sources
