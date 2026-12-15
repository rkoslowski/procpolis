#pragma once

#include <procpolis/common/unique_fd.hpp>
#include <procpolis/server/outbox.hpp>
#include <procpolis/server/world_stream.hpp>

#include <boost/asio/awaitable.hpp>
#include <boost/asio/executor_work_guard.hpp>
#include <boost/asio/io_context.hpp>

#include <cstddef>
#include <memory>

namespace procpolis::server {

/// Writes the stream to a file (ADR 0014). It is a client like a browser, only without a network:
/// if the disk is too slow, it skips ahead to a new keyframe and never holds up the model.
///
/// It needs a thread of its own, the one that calls run(), because writing to a disk blocks.
class Recorder {
public:
    /// Writes to the start of `file`. `stream` must outlive the recorder.
    Recorder(common::UniqueFd file, WorldStream& stream);

    /// Writes until finish() or stop(). If the disk is full, it logs that and stops writing.
    void run();

    // Any thread may call these.

    /// Begins with the state of now.
    void start();
    /// Writes everything the stream has been told so far, then ends run(). The stream must still be
    /// running.
    void finish();
    /// Ends run() at once. The file is readable up to the last complete message.
    void stop();

private:
    boost::asio::awaitable<void> write();
    /// Asks for a new keyframe if it is time for one, after `bytes` has been written.
    void count(const proto::Bytes& bytes);

    common::UniqueFd file_;
    WorldStream& stream_;
    boost::asio::io_context loop_{1};
    boost::asio::executor_work_guard<boost::asio::io_context::executor_type> work_;
    /// Only while recording.
    std::shared_ptr<Outbox> outbox_;

    std::size_t keyframe_bytes_{0};
    std::size_t live_bytes_{0};
    bool in_keyframe_{false};
    bool keyframe_requested_{false};
};

} // namespace procpolis::server
