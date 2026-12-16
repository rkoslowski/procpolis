#pragma once

#include <procpolis/common/result.hpp>
#include <procpolis/server/static_files.hpp>
#include <procpolis/server/world_stream.hpp>

#include <boost/asio/io_context.hpp>

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace procpolis::server {

inline constexpr std::uint16_t kDefaultPort = 7407;

struct ServerConfig {
    /// 0 lets the kernel pick a free port (used by tests).
    std::uint16_t port = kDefaultPort;
    /// The secret every WebSocket client must send first (ADR 0006).
    std::string token;
    /// Extra origins admitted to the WebSocket, such as the Vite dev server. Loopback only.
    std::vector<std::string> extra_origins;
    /// Budget for the WebSocket handshake plus the Auth message.
    std::chrono::milliseconds auth_timeout{std::chrono::seconds{5}};
    /// Budget for reading one HTTP request and writing its response.
    std::chrono::milliseconds http_timeout{std::chrono::seconds{10}};
    /// Live frames queued for one client before it gets a fresh keyframe instead.
    std::size_t max_queued_bytes = std::size_t{8} << 20U;
};

namespace detail {
struct ServerState;
} // namespace detail

/// HTTP for the web app plus the WebSocket stream, on 127.0.0.1 only.
///
/// Every connection is one C++20 coroutine on the io_context (ADR 0005). The flow of a session
/// reads top to bottom: read request → check Host → upgrade → check Origin → read Auth → stream.
/// The io_context and the stream must outlive the Server and its sessions.
class Server {
public:
    Server(boost::asio::io_context& ioc, ServerConfig config, StaticFiles files,
           WorldStream& stream);

    /// Binds 127.0.0.1:port and starts accepting. Returns the bound port.
    [[nodiscard]] common::Result<std::uint16_t> start();

    /// Stops accepting new connections. Safe to call from any thread.
    void stop();

private:
    std::shared_ptr<detail::ServerState> state_;
};

} // namespace procpolis::server
