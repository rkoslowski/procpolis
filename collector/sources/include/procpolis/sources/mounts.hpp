#pragma once

#include <procpolis/common/unique_fd.hpp>
#include <procpolis/model/observation.hpp>

#include <boost/asio/awaitable.hpp>

#include <filesystem>
#include <functional>
#include <string_view>
#include <vector>

namespace procpolis::sources {

/// Parses the contents of /proc/PID/mountinfo (proc_pid_mountinfo(5)). Skips malformed lines.
[[nodiscard]] std::vector<proto::MountEntry> parse_mountinfo(std::string_view text);

inline constexpr const char* kOwnMountTable = "/proc/self/mountinfo";

/// Reads a mount table with the free space of each filesystem, and follows changes of both.
class MountSource {
public:
    using Sink = std::function<void(model::Batch)>;

    /// `table` is /proc/PID/mountinfo. The paths in it must mean the same here as for that process.
    /// Throws std::system_error if it can't be read.
    explicit MountSource(Sink sink, std::filesystem::path table = kOwnMountTable);

    /// Reads the table and passes it on. If that fails, the last one stays valid: it logs the error
    /// and waits for the next change.
    void read();

    /// Calls read() after every change until the io_context stops. Keep the object alive.
    boost::asio::awaitable<void> follow();

    /// Calls read() every few seconds, because nothing else says that free space changed. The model
    /// passes the table on only if it differs.
    boost::asio::awaitable<void> refresh();

private:
    Sink sink_;
    std::filesystem::path table_;
    /// The kernel reports on this descriptor what changed since it was opened, so it is opened
    /// before the first read. Then no change can slip through in between.
    common::UniqueFd changes_;
};

} // namespace procpolis::sources
