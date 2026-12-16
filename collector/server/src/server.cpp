#include <procpolis/server/http_policy.hpp>
#include <procpolis/server/server.hpp>

#include <procpolis/common/log.hpp>
#include <procpolis/common/token.hpp>

#include <boost/asio/as_tuple.hpp>
#include <boost/asio/awaitable.hpp>
#include <boost/asio/co_spawn.hpp>
#include <boost/asio/ip/tcp.hpp>
#include <boost/asio/post.hpp>
#include <boost/asio/steady_timer.hpp>
#include <boost/asio/use_awaitable.hpp>
#include <boost/beast/core/flat_buffer.hpp>
#include <boost/beast/core/tcp_stream.hpp>
#include <boost/beast/http.hpp>
#include <boost/beast/websocket.hpp>

#include <cstddef>
#include <cstdint>
#include <exception>
#include <span>
#include <stdexcept>
#include <string_view>
#include <utility>
#include <vector>

namespace procpolis::server {

namespace asio = boost::asio;
namespace beast = boost::beast;
namespace http = beast::http;
namespace websocket = beast::websocket;
using tcp = asio::ip::tcp;

namespace detail {

/// What every session needs. Immutable once the server has started, and shared by all sessions,
/// so it lives as long as the longest session, even if the Server object is gone.
struct SessionContext {
    ServerConfig config;
    std::uint16_t port{};
    StaticFiles files;
    WorldStream* stream{};
    std::string csp;
};

struct ServerState {
    ServerState(asio::io_context& ioc, ServerConfig cfg, StaticFiles static_files,
                WorldStream& world_stream)
        : acceptor{ioc}, config{std::move(cfg)}, files{std::move(static_files)},
          stream{&world_stream} {}

    tcp::acceptor acceptor;
    // Moved into the SessionContext by start().
    ServerConfig config;
    StaticFiles files;
    WorldStream* stream;
};

} // namespace detail

namespace {

using common::log_error;
using common::log_info;
using detail::SessionContext;
using Request = http::request<http::empty_body>;
using ContextPtr = std::shared_ptr<const SessionContext>;
using WebSocket = websocket::stream<beast::tcp_stream>;

// as_tuple turns errors into return values: `auto [ec, n] = co_await ...`. Without it, every
// failed read would throw, and a disconnecting client is not an exceptional event (CLAUDE.md).
constexpr auto kUseTuple = asio::as_tuple(asio::use_awaitable);

constexpr std::size_t kMaxHeaderBytes = std::size_t{8} * 1024;

/// Completion for co_spawn. A coroutine that still throws has hit a programmer error (for
/// example bad_alloc or a Beast precondition), so it is rethrown and ends io_context::run().
void rethrow_if_failed(const std::exception_ptr& error) {
    if (error) {
        std::rethrow_exception(error);
    }
}

template <typename Body>
void add_common_headers(http::response<Body>& res, const SessionContext& ctx) {
    res.set(http::field::server, "procpolis");
    res.set(http::field::content_security_policy, ctx.csp);
    res.set(http::field::x_content_type_options, "nosniff");
    res.set("Referrer-Policy", "no-referrer");
    res.set("Cross-Origin-Opener-Policy", "same-origin");
    res.set("Cross-Origin-Resource-Policy", "same-origin");
    res.set(http::field::cache_control, "no-store");
    // One request per connection keeps the session coroutine linear. On localhost the extra
    // TCP handshakes cost nothing measurable.
    res.keep_alive(false);
}

http::response<http::string_body> text_response(http::status status, unsigned version,
                                                std::string_view body, const SessionContext& ctx) {
    http::response<http::string_body> res{status, version};
    add_common_headers(res, ctx);
    res.set(http::field::content_type, "text/plain; charset=utf-8");
    res.body() = body;
    res.prepare_payload();
    return res;
}

std::span<const std::uint8_t> bytes_of(const beast::flat_buffer& buffer) {
    const auto data = buffer.data();
    return {static_cast<const std::uint8_t*>(data.data()), data.size()};
}

// Coroutine parameters are taken by value throughout. A reference parameter would dangle as soon
// as the caller's frame is gone, which for co_spawn'ed coroutines is immediately.

template <typename Body>
asio::awaitable<void> send_response(beast::tcp_stream stream, http::response<Body> res) {
    // The deadline set before reading the request still applies, so a client that stops
    // reading can't hold the connection open.
    co_await http::async_write(stream, res, kUseTuple);
    beast::error_code ignored;
    stream.socket().shutdown(tcp::socket::shutdown_send, ignored);
}

asio::awaitable<void> serve_static(beast::tcp_stream stream, Request req, ContextPtr ctx) {
    if (req.method() != http::verb::get) {
        auto res = text_response(http::status::method_not_allowed, req.version(),
                                 "method not allowed\n", *ctx);
        res.set(http::field::allow, "GET");
        co_await send_response(std::move(stream), std::move(res));
        co_return;
    }
    const StaticFile* file = ctx->files.find(req.target());
    if (file == nullptr) {
        co_await send_response(
            std::move(stream),
            text_response(http::status::not_found, req.version(), "not found\n", *ctx));
        co_return;
    }
    // span_body points into the in-memory file instead of copying it. Safe, because `ctx` owns
    // the files and this frame holds `ctx` until the write has finished.
    http::response<http::span_body<const char>> res{http::status::ok, req.version()};
    add_common_headers(res, *ctx);
    res.set(http::field::content_type, file->content_type);
    res.body() = {file->body.data(), file->body.size()};
    res.prepare_payload();
    co_await send_response(std::move(stream), std::move(res));
}

enum class AuthVerdict : std::uint8_t { Ok, BadMessage, Unauthorized };

AuthVerdict check_auth(bool binary, std::span<const std::uint8_t> bytes, std::string_view secret) {
    if (!binary) {
        return AuthVerdict::BadMessage;
    }
    const auto message = proto::decode(bytes, proto::kMaxClientMessageBytes);
    if (!message) {
        return AuthVerdict::BadMessage;
    }
    const proto::Auth* auth = (*message)->body_as_Auth();
    if (auth == nullptr) {
        return AuthVerdict::BadMessage;
    }
    const auto* token = auth->token();
    const std::string_view candidate =
        token == nullptr ? std::string_view{} : std::string_view{token->c_str(), token->size()};
    return common::tokens_equal(candidate, secret) ? AuthVerdict::Ok : AuthVerdict::Unauthorized;
}

/// Sends what the outbox holds, until it is closed or the client is gone. Runs next to the reading
/// loop of the session: Beast allows one read and one write at the same time.
asio::awaitable<void> write_messages(std::shared_ptr<WebSocket> ws,
                                     std::shared_ptr<Outbox> outbox) {
    while (const SharedBytes message = co_await outbox->next()) {
        if (auto [ec, n] = co_await ws->async_write(asio::buffer(*message), kUseTuple); ec) {
            break;
        }
    }
    // Ends the reading loop, if it is still running.
    beast::error_code ignored;
    beast::get_lowest_layer(*ws).socket().close(ignored);
}

asio::awaitable<void> run_websocket(beast::tcp_stream stream, Request req, ContextPtr ctx) {
    if (!origin_allowed(req[http::field::origin], ctx->port, ctx->config.extra_origins)) {
        // The Origin value itself is not logged: it is attacker-chosen text.
        log_info("rejected a WebSocket upgrade from a foreign Origin");
        co_await send_response(
            std::move(stream),
            text_response(http::status::forbidden, req.version(), "origin not allowed\n", *ctx));
        co_return;
    }

    // Shared, because the writing coroutine may outlive this one by a moment.
    const auto shared = std::make_shared<WebSocket>(std::move(stream));
    WebSocket& ws = *shared;
    // One deadline on the TCP stream covers the handshake and the Auth message. When it passes,
    // Beast closes the socket and the pending read fails with beast::error::timeout.
    beast::get_lowest_layer(ws).expires_after(ctx->config.auth_timeout);
    // Beast enforces the limit while reading, before the message is buffered in full. A larger
    // message fails the read and Beast closes with status 1009 (too big).
    ws.read_message_max(proto::kMaxClientMessageBytes);
    ws.set_option(websocket::stream_base::decorator(
        [](websocket::response_type& res) { res.set(http::field::server, "procpolis"); }));

    if (auto [ec] = co_await ws.async_accept(req, kUseTuple); ec) {
        co_return;
    }

    beast::flat_buffer buffer;
    if (auto [ec, n] = co_await ws.async_read(buffer, kUseTuple); ec) {
        log_info("WebSocket client did not authenticate: {}", ec.message());
        co_return;
    }
    ws.binary(true);

    const auto verdict = check_auth(ws.got_binary(), bytes_of(buffer), ctx->config.token);
    if (verdict != AuthVerdict::Ok) {
        log_info("WebSocket client failed authentication");
        const auto reply = verdict == AuthVerdict::Unauthorized
                               ? proto::encode_error(proto::ErrorCode::Unauthorized, "unauthorized")
                               : proto::encode_error(proto::ErrorCode::BadMessage, "expected Auth");
        // Still under the auth deadline, so neither step can hang.
        co_await ws.async_write(asio::buffer(reply), kUseTuple);
        co_await ws.async_close(websocket::close_code::policy_error, kUseTuple);
        co_return;
    }

    // Authenticated: the auth deadline ends here. From now on the WebSocket layer pings an idle
    // peer and drops it if the ping goes unanswered.
    beast::get_lowest_layer(ws).expires_never();
    ws.set_option(websocket::stream_base::timeout::suggested(beast::role_type::server));
    log_info("WebSocket client authenticated");

    const auto hello = proto::encode_hello();
    if (auto [ec, n] = co_await ws.async_write(asio::buffer(hello), kUseTuple); ec) {
        co_return;
    }

    const auto outbox =
        std::make_shared<Outbox>(ws.get_executor(), ctx->config.max_queued_bytes,
                                 [stream = ctx->stream](std::shared_ptr<Outbox> self) {
                                     stream->subscribe(std::move(self));
                                 });
    asio::co_spawn(ws.get_executor(), write_messages(shared, outbox), rethrow_if_failed);

    // Clients send nothing after Auth, but anything they do send is still verified.
    for (;;) {
        buffer.clear();
        if (auto [ec, n] = co_await ws.async_read(buffer, kUseTuple); ec) {
            break; // closed by the client, timed out, or too big
        }
        if (!ws.got_binary() || !proto::decode(bytes_of(buffer), proto::kMaxClientMessageBytes)) {
            co_await ws.async_close(websocket::close_code::policy_error, kUseTuple);
            break;
        }
    }
    outbox->close();
}

asio::awaitable<void> run_session(tcp::socket socket, ContextPtr ctx) {
    beast::tcp_stream stream{std::move(socket)};
    beast::flat_buffer buffer;
    http::request_parser<http::empty_body> parser;
    // Small, fixed limits: our requests are a GET with a handful of headers. empty_body also
    // means any request body is a parse error.
    parser.header_limit(kMaxHeaderBytes);
    // One deadline for the whole request, so a client sending one byte a second can't hold the
    // connection (slowloris).
    stream.expires_after(ctx->config.http_timeout);

    if (auto [ec, n] = co_await http::async_read(stream, buffer, parser, kUseTuple); ec) {
        co_return;
    }
    Request req = parser.release();

    if (!host_allowed(req[http::field::host], ctx->port)) {
        log_info("rejected a request with a foreign Host header");
        co_await send_response(
            std::move(stream),
            text_response(http::status::forbidden, req.version(), "host not allowed\n", *ctx));
        co_return;
    }
    if (websocket::is_upgrade(req)) {
        if (req.target() != "/ws") {
            co_await send_response(
                std::move(stream),
                text_response(http::status::not_found, req.version(), "not found\n", *ctx));
            co_return;
        }
        co_await run_websocket(std::move(stream), std::move(req), std::move(ctx));
        co_return;
    }
    co_await serve_static(std::move(stream), std::move(req), std::move(ctx));
}

asio::awaitable<void> accept_loop(std::shared_ptr<detail::ServerState> state, ContextPtr ctx) {
    asio::steady_timer backoff{state->acceptor.get_executor()};
    for (;;) {
        auto [ec, socket] = co_await state->acceptor.async_accept(kUseTuple);
        if (ec == asio::error::operation_aborted || !state->acceptor.is_open()) {
            co_return; // stop()
        }
        if (ec) {
            // Usually EMFILE. Wait a little instead of spinning on an error that persists.
            log_error("accept failed: {}", ec.message());
            backoff.expires_after(std::chrono::milliseconds{100});
            co_await backoff.async_wait(kUseTuple);
            continue;
        }
        asio::co_spawn(state->acceptor.get_executor(), run_session(std::move(socket), ctx),
                       rethrow_if_failed);
    }
}

} // namespace

Server::Server(asio::io_context& ioc, ServerConfig config, StaticFiles files, WorldStream& stream)
    : state_{std::make_shared<detail::ServerState>(ioc, std::move(config), std::move(files),
                                                   stream)} {}

common::Result<std::uint16_t> Server::start() {
    auto& acceptor = state_->acceptor;
    if (acceptor.is_open()) {
        throw std::logic_error("procpolis: Server::start() called twice");
    }
    if (state_->config.token.empty()) {
        throw std::logic_error("procpolis: Server needs a token");
    }

    // Loopback only: other machines on the network can't even open a TCP connection.
    const tcp::endpoint endpoint{asio::ip::address_v4::loopback(), state_->config.port};
    boost::system::error_code ec;
    acceptor.open(endpoint.protocol(), ec);
    if (!ec) {
        // Lets a restarted server bind while old connections sit in TIME_WAIT. On Linux it does
        // not let a second process listen on the same port.
        acceptor.set_option(tcp::acceptor::reuse_address(true), ec);
    }
    if (!ec) {
        acceptor.bind(endpoint, ec);
    }
    if (!ec) {
        acceptor.listen(asio::socket_base::max_listen_connections, ec);
    }
    const auto local = ec ? tcp::endpoint{} : acceptor.local_endpoint(ec);
    if (ec) {
        boost::system::error_code ignored;
        acceptor.close(ignored);
        return std::unexpected{std::error_code{ec}};
    }

    const std::uint16_t port = local.port();
    auto ctx = std::make_shared<const SessionContext>(
        SessionContext{.config = std::move(state_->config),
                       .port = port,
                       .files = std::move(state_->files),
                       .stream = state_->stream,
                       .csp = content_security_policy(port)});
    asio::co_spawn(acceptor.get_executor(), accept_loop(state_, std::move(ctx)), rethrow_if_failed);
    return port;
}

void Server::stop() {
    // The acceptor belongs to the io_context thread, so closing it is posted there.
    asio::post(state_->acceptor.get_executor(), [state = state_] {
        boost::system::error_code ignored;
        state->acceptor.close(ignored);
    });
}

} // namespace procpolis::server
