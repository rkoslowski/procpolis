#include <procpolis/server/world_stream.hpp>

#include <boost/asio/post.hpp>

#include <algorithm>
#include <chrono>
#include <utility>

namespace procpolis::server {

namespace asio = boost::asio;

namespace {

/// 30 frames per second: changes within one tick are merged.
constexpr std::chrono::milliseconds kTick{33};

} // namespace

WorldStream::WorldStream(asio::io_context& ioc) : ioc_{ioc}, timer_{ioc} {}

void WorldStream::post(model::Batch batch) {
    asio::post(ioc_, [this, batch = std::move(batch)]() mutable {
        world_.apply(std::move(batch));
        if (tick_scheduled_ || !world_.has_changes()) {
            return;
        }
        tick_scheduled_ = true;
        timer_.expires_after(kTick);
        timer_.async_wait([this](const boost::system::error_code& error) {
            if (!error) {
                tick_scheduled_ = false;
                publish();
            }
        });
    });
}

void WorldStream::subscribe(std::shared_ptr<Outbox> outbox) {
    asio::post(ioc_, [this, outbox = std::move(outbox)] {
        // Send what the others still wait for first, so the keyframe and the tick number agree.
        publish();
        asio::post(outbox->executor(), [outbox, chunks = proto::encode_keyframe(
                                                    tick_, world_.entities(), world_.coverage(),
                                                    world_.mounts(), world_.facts())]() mutable {
            outbox->push_keyframe(std::move(chunks));
        });
        const bool known = std::ranges::any_of(
            subscribers_, [&](const auto& other) { return other.lock() == outbox; });
        if (!known) {
            subscribers_.push_back(outbox);
        }
    });
}

void WorldStream::finish(std::shared_ptr<Outbox> outbox) {
    asio::post(ioc_, [this, outbox = std::move(outbox)] {
        publish();
        asio::post(outbox->executor(), [outbox] { outbox->finish(); });
    });
}

void WorldStream::publish() {
    if (!world_.has_changes()) {
        return;
    }
    ++tick_;
    const auto frame =
        std::make_shared<const proto::Bytes>(proto::encode_delta(tick_, world_.take_delta()));
    std::erase_if(subscribers_, [](const auto& subscriber) { return subscriber.expired(); });
    for (const auto& subscriber : subscribers_) {
        if (auto outbox = subscriber.lock()) {
            const auto executor = outbox->executor();
            asio::post(executor, [outbox = std::move(outbox), frame] { outbox->push_live(frame); });
        }
    }
}

} // namespace procpolis::server
