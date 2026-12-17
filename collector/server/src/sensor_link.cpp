#include <procpolis/server/sensor_link.hpp>

#include <procpolis/ipc/messages.hpp>

#include <boost/asio/buffer.hpp>
#include <boost/asio/post.hpp>
#include <boost/asio/read.hpp>
#include <boost/asio/redirect_error.hpp>
#include <boost/asio/steady_timer.hpp>
#include <boost/asio/use_awaitable.hpp>

#include <sys/socket.h>
#include <sys/un.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <iterator>
#include <span>
#include <system_error>
#include <thread>
#include <utility>
#include <variant>

namespace procpolis::server {

namespace asio = boost::asio;

common::Result<common::UniqueFd> connect_to_sensor(const std::filesystem::path& path,
                                                   std::chrono::milliseconds patience) {
    sockaddr_un address{};
    address.sun_family = AF_UNIX;
    const std::string& name = path.native();
    if (name.size() >= sizeof address.sun_path) {
        return std::unexpected{std::make_error_code(std::errc::filename_too_long)};
    }
    std::ranges::copy(name, std::begin(address.sun_path));
    // NOLINTNEXTLINE(*-reinterpret-cast): that is how the socket API takes addresses
    const auto* generic = reinterpret_cast<const sockaddr*>(&address);
    const auto give_up = std::chrono::steady_clock::now() + patience;
    for (;;) {
        common::UniqueFd socket{::socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0)};
        if (socket && ::connect(socket.get(), generic, sizeof address) == 0) {
            return socket;
        }
        const auto error = common::last_os_error();
        // Both mean that nobody waits there yet.
        const bool may_come =
            error == std::errc::no_such_file_or_directory || error == std::errc::connection_refused;
        if (!may_come || std::chrono::steady_clock::now() >= give_up) {
            return std::unexpected{error};
        }
        constexpr std::chrono::milliseconds kPause{20};
        std::this_thread::sleep_for(kPause);
    }
}

SensorLink::SensorLink(asio::io_context& loop, common::UniqueFd socket, WorldStream& stream)
    : loop_{loop}, socket_{loop, asio::local::stream_protocol{}, socket.release()},
      stream_{stream} {}

asio::awaitable<bool> SensorLink::read() {
    boost::system::error_code error;
    const auto token = asio::redirect_error(asio::use_awaitable, error);
    message_.resize(ipc::kPrefixBytes);
    co_await asio::async_read(socket_, asio::buffer(message_), token);
    if (error) {
        co_return false;
    }
    const std::size_t length = flatbuffers::ReadScalar<std::uint32_t>(message_.data());
    if (length > ipc::kMaxMessageBytes - ipc::kPrefixBytes) {
        co_return false;
    }
    message_.resize(ipc::kPrefixBytes + length);
    const std::span rest = std::span{message_}.subspan(ipc::kPrefixBytes);
    co_await asio::async_read(socket_, asio::buffer(rest.data(), rest.size()), token);
    co_return !error;
}

asio::awaitable<std::string> SensorLink::follow(std::function<void()> on_scanned,
                                                std::chrono::milliseconds patience) {
    asio::steady_timer deadline{loop_, patience};
    deadline.async_wait([this](const boost::system::error_code& error) {
        if (!error) {
            boost::system::error_code ignored;
            socket_.close(ignored); // ends the read below
        }
    });
    const bool answered = co_await read();
    deadline.cancel();
    if (stopped_) {
        co_return "";
    }
    if (!answered) {
        co_return "the sensor doesn't answer. It serves only one server at a time, and only those "
                  "of the user it was started for";
    }
    const auto greeting = ipc::decode(message_);
    const auto* hello = greeting ? std::get_if<ipc::Hello>(&*greeting) : nullptr;
    if (hello == nullptr || *hello != ipc::Hello{}) {
        co_return "the sensor is from another build than the server. Install it again: just "
                  "sensor-up";
    }

    bool scanned = false;
    while (co_await read()) {
        if (stopped_) {
            break;
        }
        auto message = ipc::decode(message_);
        auto* batch = message ? std::get_if<model::Batch>(&*message) : nullptr;
        if (batch == nullptr) {
            co_return "the sensor sent a malformed message";
        }
        const bool complete = batch->coverage && !batch->coverage->scanning;
        stream_.apply(std::move(*batch));
        if (complete && !scanned) {
            scanned = true;
            on_scanned();
        }
    }
    co_return stopped_ ? "" : "the sensor is gone";
}

void SensorLink::stop() {
    asio::post(loop_, [this] {
        stopped_ = true;
        boost::system::error_code ignored;
        socket_.close(ignored);
    });
}

} // namespace procpolis::server
