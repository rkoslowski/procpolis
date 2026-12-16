#include <procpolis/server/recorder.hpp>

#include <procpolis/common/files.hpp>
#include <procpolis/common/log.hpp>

#include <boost/asio/co_spawn.hpp>
#include <boost/asio/post.hpp>

#include <algorithm>
#include <exception>
#include <utility>

namespace procpolis::server {

namespace asio = boost::asio;

namespace {

/// Changes that may wait for a slow disk. More than for a browser, because a gap in a recording
/// stays there.
constexpr std::size_t kMaxQueuedBytes = std::size_t{64} << 20U;

/// Below this, changes are read so fast that a keyframe to skip them isn't worth its space.
constexpr std::size_t kMinKeyframeDistance = std::size_t{1} << 20U;

void rethrow(const std::exception_ptr& error) {
    if (error) {
        std::rethrow_exception(error);
    }
}

} // namespace

Recorder::Recorder(common::UniqueFd file, WorldStream& stream)
    : file_{std::move(file)}, stream_{stream}, work_{loop_.get_executor()} {}

void Recorder::run() {
    loop_.run();
}

void Recorder::start() {
    asio::post(loop_, [this] {
        outbox_ = std::make_shared<Outbox>(
            loop_.get_executor(), kMaxQueuedBytes,
            [this](std::shared_ptr<Outbox> outbox) { stream_.subscribe(std::move(outbox)); });
        asio::co_spawn(loop_, write(), rethrow);
    });
}

void Recorder::finish() {
    asio::post(loop_, [this] {
        work_.reset(); // run() returns when write() does
        if (outbox_) {
            stream_.finish(outbox_);
        }
    });
}

void Recorder::stop() {
    loop_.stop();
}

asio::awaitable<void> Recorder::write() {
    // The same beginning as on the wire, so a player needs nothing but the decoder it has.
    auto bytes = std::make_shared<const proto::Bytes>(proto::encode_hello());
    while (bytes) {
        if (const auto written = common::write_all(file_.get(), *bytes); !written) {
            common::log_error("recording stopped: {}", written.error().message());
            break;
        }
        count(*bytes);
        bytes = co_await outbox_->next();
    }
    outbox_.reset(); // the stream forgets it
}

void Recorder::count(const proto::Bytes& bytes) {
    // Our own message, so there is no need to verify it.
    const auto* frame = proto::GetSizePrefixedMessage(bytes.data())->body_as_Frame();
    if (frame == nullptr) {
        return;
    }
    const proto::FrameFlags flags{frame->flags()};
    if ((flags & proto::FrameFlags::Keyframe) == proto::FrameFlags{}) {
        live_bytes_ += bytes.size();
        if (!keyframe_requested_ && live_bytes_ > std::max(keyframe_bytes_, kMinKeyframeDistance)) {
            keyframe_requested_ = true;
            stream_.subscribe(outbox_);
        }
        return;
    }
    keyframe_bytes_ = (in_keyframe_ ? keyframe_bytes_ : 0) + bytes.size();
    in_keyframe_ = (flags & proto::FrameFlags::KeyframeEnd) == proto::FrameFlags{};
    live_bytes_ = 0;
    keyframe_requested_ = false;
}

} // namespace procpolis::server
