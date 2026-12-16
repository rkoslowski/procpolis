#include <procpolis/server/outbox.hpp>

#include <boost/asio/as_tuple.hpp>
#include <boost/asio/use_awaitable.hpp>

#include <utility>

namespace procpolis::server {

namespace asio = boost::asio;

Outbox::Outbox(asio::any_io_executor executor, std::size_t max_live_bytes, OnBehind on_behind)
    : executor_{std::move(executor)}, max_live_bytes_{max_live_bytes},
      on_behind_{std::move(on_behind)}, wakeup_{executor_, asio::steady_timer::time_point::max()} {}

void Outbox::push_keyframe(std::vector<proto::Bytes> chunks) {
    for (proto::Bytes& chunk : chunks) {
        items_.push_back(
            {.bytes = std::make_shared<const proto::Bytes>(std::move(chunk)), .live = false});
    }
    behind_ = false;
    keyframe_requested_ = false;
    wakeup_.cancel();
}

void Outbox::push_live(SharedBytes frame) {
    if (behind_) {
        return; // the coming keyframe contains it
    }
    if (live_bytes_ + frame->size() > max_live_bytes_) {
        // Keyframe chunks stay: a partly sent keyframe must end, or the client can't use it.
        std::erase_if(items_, [](const Item& item) { return item.live; });
        live_bytes_ = 0;
        behind_ = true;
    } else {
        live_bytes_ += frame->size();
        items_.push_back({.bytes = std::move(frame), .live = true});
    }
    wakeup_.cancel();
}

asio::awaitable<SharedBytes> Outbox::next() {
    while (!closed_ && items_.empty()) {
        if (behind_ && !keyframe_requested_) {
            keyframe_requested_ = true;
            on_behind_(shared_from_this());
        }
        if (finishing_ && !behind_) {
            co_return nullptr;
        }
        co_await wakeup_.async_wait(asio::as_tuple(asio::use_awaitable));
    }
    if (closed_) {
        co_return nullptr;
    }
    const Item item = std::move(items_.front());
    items_.pop_front();
    if (item.live) {
        live_bytes_ -= item.bytes->size();
    }
    co_return item.bytes;
}

void Outbox::close() {
    closed_ = true;
    wakeup_.cancel();
}

void Outbox::finish() {
    finishing_ = true;
    wakeup_.cancel();
}

} // namespace procpolis::server
