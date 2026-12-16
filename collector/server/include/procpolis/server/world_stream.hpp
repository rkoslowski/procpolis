#pragma once

#include <procpolis/model/world.hpp>
#include <procpolis/server/outbox.hpp>

#include <boost/asio/io_context.hpp>
#include <boost/asio/steady_timer.hpp>

#include <cstdint>
#include <memory>
#include <vector>

namespace procpolis::server {

/// Owns the world model and turns its changes into frames (ADR 0003, ADR 0005).
///
/// Everything happens on the thread that runs `ioc`. The public functions (except apply() and
/// world()) only post work there, so any thread may call them.
class WorldStream {
public:
    explicit WorldStream(boost::asio::io_context& ioc);

    /// Applies observations. The next tick sends what they changed. Only for the thread that runs
    /// `ioc`.
    void apply(model::Batch batch);

    /// The same for any other thread.
    void post(model::Batch batch);

    /// Sends the full state to `outbox`, and from then on every frame. Because one thread does
    /// both, the first live frame continues exactly where the keyframe ends.
    void subscribe(std::shared_ptr<Outbox> outbox);

    /// Sends every change that was posted before, then lets `outbox` finish.
    void finish(std::shared_ptr<Outbox> outbox);

    /// The model itself. Only for when no thread runs `ioc` any more.
    [[nodiscard]] const model::World& world() const noexcept { return world_; }

private:
    void publish();

    boost::asio::io_context& ioc_;
    boost::asio::steady_timer timer_;
    /// The timer runs only while there is something to send, so an idle city costs nothing.
    bool tick_scheduled_{false};
    model::World world_;
    std::uint64_t tick_{0};
    std::vector<std::weak_ptr<Outbox>> subscribers_;
};

} // namespace procpolis::server
