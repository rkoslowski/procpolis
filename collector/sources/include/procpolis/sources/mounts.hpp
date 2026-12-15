#pragma once

#include <procpolis/common/unique_fd.hpp>
#include <procpolis/model/observation.hpp>

#include <boost/asio/awaitable.hpp>

#include <functional>
#include <string_view>
#include <vector>

namespace procpolis::sources {

/// Parses the contents of /proc/PID/mountinfo (proc_pid_mountinfo(5)). Skips malformed lines.
[[nodiscard]] std::vector<proto::MountEntry> parse_mountinfo(std::string_view text);

/// Reads the mount table of our mount namespace with the free space of each filesystem, and follows
/// changes of both.
class MountSource {
public:
    using Sink = std::function<void(model::Batch)>;

    /// Throws std::system_error if /proc is not available.
    explicit MountSource(Sink sink);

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
    /// The kernel reports on this descriptor what changed since it was opened, so it is opened
    /// before the first read. Then no change can slip through in between.
    common::UniqueFd changes_;
};

} // namespace procpolis::sources
