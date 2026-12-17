#pragma once

#include <procpolis/common/result.hpp>
#include <procpolis/common/unique_fd.hpp>
#include <procpolis/proto/messages.hpp>
#include <procpolis/server/world_stream.hpp>

#include <boost/asio/awaitable.hpp>
#include <boost/asio/io_context.hpp>
#include <boost/asio/local/stream_protocol.hpp>

#include <chrono>
#include <filesystem>
#include <functional>
#include <string>

namespace procpolis::server {

/// Connects to the sensor. If it isn't there yet, tries again until `patience` runs out. Blocks.
[[nodiscard]] common::Result<common::UniqueFd>
connect_to_sensor(const std::filesystem::path& path, std::chrono::milliseconds patience);

/// Receives what the sensor sees and passes it on to the model (ADR 0018).
///
/// It runs on the thread of the model and reads a message only when the one before has been
/// applied. So if the model is slow, the sensor has to wait, and nothing piles up in between.
class SensorLink {
public:
    /// `loop` is the one that runs `stream`.
    SensorLink(boost::asio::io_context& loop, common::UniqueFd socket, WorldStream& stream);

    /// Follows the sensor until the connection ends, and returns why, as a message for the user.
    /// Empty after stop(). `on_scanned` is called once, when the whole city is known. Keep the
    /// object alive.
    [[nodiscard]] boost::asio::awaitable<std::string> follow(std::function<void()> on_scanned,
                                                             std::chrono::milliseconds patience);

    /// Ends the connection. Nothing that was not applied before will be. Any thread may call it.
    void stop();

private:
    /// Reads one message into `message_`. False if the connection ended or the length is absurd.
    boost::asio::awaitable<bool> read();

    boost::asio::io_context& loop_;
    boost::asio::local::stream_protocol::socket socket_;
    WorldStream& stream_;
    proto::Bytes message_;
    bool stopped_{false};
};

} // namespace procpolis::server
