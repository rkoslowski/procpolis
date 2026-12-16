#pragma once

#include <procpolis/proto/messages.hpp>

#include <boost/asio/any_io_executor.hpp>
#include <boost/asio/awaitable.hpp>
#include <boost/asio/steady_timer.hpp>

#include <cstddef>
#include <deque>
#include <functional>
#include <memory>
#include <vector>

namespace procpolis::server {

/// An encoded message, shared by all clients it goes to.
using SharedBytes = std::shared_ptr<const proto::Bytes>;

/// The messages waiting for one client, with a limit.
///
/// A client that reads too slowly loses its queued live frames. Once it has caught up with the
/// rest, it gets a fresh keyframe, which contains everything it missed. A new client is simply
/// one that has missed everything so far.
///
/// Belongs to the network thread; call everything on its executor.
class Outbox : public std::enable_shared_from_this<Outbox> {
public:
    using OnBehind = std::function<void(std::shared_ptr<Outbox>)>;

    /// `on_behind` must arrange for a push_keyframe() on the outbox it receives.
    Outbox(boost::asio::any_io_executor executor, std::size_t max_live_bytes, OnBehind on_behind);

    [[nodiscard]] const boost::asio::any_io_executor& executor() const noexcept {
        return executor_;
    }

    void push_keyframe(std::vector<proto::Bytes> chunks);
    void push_live(SharedBytes frame);

    /// The next message to send, or null at the end.
    boost::asio::awaitable<SharedBytes> next();
    /// Ends at once. What is still queued is lost.
    void close();
    /// Ends after everything has been sent, including a keyframe if one is missing.
    void finish();

private:
    struct Item {
        SharedBytes bytes;
        bool live{};
    };

    boost::asio::any_io_executor executor_;
    std::size_t max_live_bytes_;
    OnBehind on_behind_;
    /// Never expires. Cancelling it wakes next(), like a condition variable for coroutines.
    boost::asio::steady_timer wakeup_;
    std::deque<Item> items_;
    std::size_t live_bytes_{0};
    bool behind_{true};
    bool keyframe_requested_{false};
    bool closed_{false};
    bool finishing_{false};
};

} // namespace procpolis::server
