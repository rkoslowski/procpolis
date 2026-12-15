// End-to-end tests: the real server on an ephemeral loopback port, in its own thread, driven by
// a plain synchronous Beast client, the way a browser (or an attacker's page) would talk to it.

#include <procpolis/model/world.hpp>
#include <procpolis/proto/messages.hpp>
#include <procpolis/server/server.hpp>
#include <procpolis/server/static_files.hpp>
#include <procpolis/sources/fs_scanner.hpp>

#include "temp_dir.hpp"

#include <boost/asio/io_context.hpp>
#include <boost/asio/ip/tcp.hpp>
#include <boost/beast/core/flat_buffer.hpp>
#include <boost/beast/http.hpp>
#include <boost/beast/websocket.hpp>

#include <catch2/catch_test_macros.hpp>

#include <array>
#include <chrono>
#include <cstdint>
#include <fstream>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <thread>
#include <utility>

namespace asio = boost::asio;
namespace beast = boost::beast;
namespace http = beast::http;
namespace websocket = beast::websocket;
namespace proto = procpolis::proto;
using tcp = asio::ip::tcp;
using namespace std::chrono_literals;

namespace {

constexpr std::string_view kToken =
    "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
constexpr std::string_view kIndex = "<!doctype html><title>procpolis</title>";

class TestServer {
public:
    explicit TestServer(std::chrono::milliseconds auth_timeout = 5s) {
        {
            std::ofstream out{web_ / "index.html", std::ios::binary};
            out << kIndex;
        }
        {
            std::ofstream out{outside_ / "secret.txt", std::ios::binary};
            out << "secret";
        }
        auto files = procpolis::server::StaticFiles::load(web_.path());
        REQUIRE(files.has_value());
        // The world is the web root's own tree: one directory with index.html in it.
        const auto roots = procpolis::sources::open_roots(std::array{web_.path()});
        REQUIRE(roots.has_value());
        procpolis::model::World world;
        world.add_root(roots->front().entry);
        procpolis::sources::scan(roots->front(), [&](procpolis::model::Listing listing) {
            world.apply(std::move(listing));
        });
        auto keyframe = proto::encode_keyframe(0, world.entities());
        procpolis::server::ServerConfig config;
        config.port = 0;
        config.token = kToken;
        config.auth_timeout = auth_timeout;
        server_.emplace(ioc_, std::move(config), std::move(*files), std::move(keyframe));
        const auto port = server_->start();
        REQUIRE(port.has_value());
        port_ = *port;
        thread_ = std::jthread{[this] { ioc_.run(); }};
    }

    ~TestServer() {
        ioc_.stop();
        thread_.join();
    }

    TestServer(const TestServer&) = delete;
    TestServer& operator=(const TestServer&) = delete;
    TestServer(TestServer&&) = delete;
    TestServer& operator=(TestServer&&) = delete;

    [[nodiscard]] std::uint16_t port() const { return port_; }
    [[nodiscard]] std::string host() const { return "127.0.0.1:" + std::to_string(port_); }
    [[nodiscard]] std::string origin() const { return "http://" + host(); }

private:
    procpolis::test::TempDir outside_;
    procpolis::test::TempDir web_;
    asio::io_context ioc_{1};
    std::optional<procpolis::server::Server> server_;
    std::uint16_t port_{};
    std::jthread thread_;
};

std::span<const std::uint8_t> bytes_of(const beast::flat_buffer& buffer) {
    const auto data = buffer.data();
    return {static_cast<const std::uint8_t*>(data.data()), data.size()};
}

const proto::Message* decode_or_fail(const beast::flat_buffer& buffer) {
    const auto message = proto::decode(bytes_of(buffer), std::size_t{16} << 20U);
    REQUIRE(message.has_value());
    return *message;
}

http::response<http::string_body> http_request(const TestServer& server, http::verb verb,
                                               std::string_view target, std::string_view host) {
    asio::io_context ioc;
    tcp::socket socket{ioc};
    socket.connect({asio::ip::address_v4::loopback(), server.port()});
    http::request<http::empty_body> req{verb, target, 11};
    req.set(http::field::host, host);
    http::write(socket, req);
    beast::flat_buffer buffer;
    http::response<http::string_body> res;
    http::read(socket, buffer, res);
    return res;
}

/// A WebSocket client. The handshake result is kept, so tests can inspect a refusal.
class WsClient {
public:
    WsClient(const TestServer& server, std::optional<std::string> origin, const std::string& host,
             std::string_view target = "/ws") {
        ws_.next_layer().connect({asio::ip::address_v4::loopback(), server.port()});
        ws_.set_option(websocket::stream_base::decorator(
            [origin = std::move(origin)](websocket::request_type& req) {
                if (origin) {
                    req.set(http::field::origin, *origin);
                }
            }));
        ws_.handshake(response_, host, target, handshake_error_);
        ws_.binary(true);
    }

    /// A client that passes the Host and Origin checks.
    explicit WsClient(const TestServer& server)
        : WsClient(server, server.origin(), server.host()) {}

    [[nodiscard]] beast::error_code handshake_error() const { return handshake_error_; }
    [[nodiscard]] const websocket::response_type& response() const { return response_; }
    websocket::stream<tcp::socket>& ws() { return ws_; }

    void send(const proto::Bytes& message) { ws_.write(asio::buffer(message)); }

    beast::error_code read(beast::flat_buffer& buffer) {
        beast::error_code ec;
        ws_.read(buffer, ec);
        return ec;
    }

private:
    asio::io_context ioc_;
    websocket::stream<tcp::socket> ws_{ioc_};
    websocket::response_type response_;
    beast::error_code handshake_error_;
};

/// Reads the server's Error reply, then expects the server to close with policy_error.
void expect_rejected(WsClient& client, proto::ErrorCode code) {
    beast::flat_buffer buffer;
    REQUIRE_FALSE(client.read(buffer));
    const auto* error = decode_or_fail(buffer)->body_as_Error();
    REQUIRE(error != nullptr);
    CHECK(error->code() == code);

    buffer.clear();
    CHECK(client.read(buffer) == websocket::error::closed);
    CHECK(client.ws().reason().code == websocket::close_code::policy_error);
}

} // namespace

TEST_CASE("an authenticated client receives Hello and then the keyframe") {
    const TestServer server;
    WsClient client{server};
    REQUIRE_FALSE(client.handshake_error());
    client.send(proto::encode_auth(kToken));

    beast::flat_buffer buffer;
    REQUIRE_FALSE(client.read(buffer));
    const auto* hello = decode_or_fail(buffer)->body_as_Hello();
    REQUIRE(hello != nullptr);
    CHECK(hello->protocol_version() == proto::kProtocolVersion);
    CHECK(hello->schema_hash() == proto::kSchemaHash);

    buffer.clear();
    REQUIRE_FALSE(client.read(buffer));
    const auto* frame = decode_or_fail(buffer)->body_as_Frame();
    REQUIRE(frame != nullptr);
    CHECK(frame->flags() == (proto::FrameFlags::Keyframe | proto::FrameFlags::KeyframeEnd));
    REQUIRE(frame->fs_creates() != nullptr);
    REQUIRE(frame->fs_creates()->ids()->size() == 2); // the directory and index.html
    CHECK(frame->fs_creates()->sizes()->Get(1) == static_cast<double>(kIndex.size()));

    client.ws().close(websocket::close_code::normal);
}

TEST_CASE("a wrong token is refused with Unauthorized") {
    const TestServer server;
    WsClient client{server};
    REQUIRE_FALSE(client.handshake_error());
    std::string wrong{kToken};
    wrong.back() = '0';
    client.send(proto::encode_auth(wrong));
    expect_rejected(client, proto::ErrorCode::Unauthorized);
}

TEST_CASE("a first message that is not a valid Auth is refused") {
    const TestServer server;
    WsClient client{server};
    REQUIRE_FALSE(client.handshake_error());

    SECTION("garbage bytes") {
        client.ws().write(asio::buffer(std::string_view{"GET /secret"}));
    }
    SECTION("a valid message of the wrong type") {
        client.send(proto::encode_hello());
    }
    SECTION("a valid Auth sent as a text frame") {
        client.ws().text(true);
        client.send(proto::encode_auth(kToken));
    }
    expect_rejected(client, proto::ErrorCode::BadMessage);
}

TEST_CASE("an oversized first message is refused before it is buffered") {
    const TestServer server;
    WsClient client{server};
    REQUIRE_FALSE(client.handshake_error());
    const proto::Bytes big(proto::kMaxClientMessageBytes + 1, 0);
    client.send(big);

    beast::flat_buffer buffer;
    CHECK(client.read(buffer) == websocket::error::closed);
    CHECK(client.ws().reason().code == websocket::close_code::too_big);
}

TEST_CASE("a client that never authenticates is dropped after the deadline") {
    const TestServer server{200ms};
    WsClient client{server};
    REQUIRE_FALSE(client.handshake_error());

    const auto start = std::chrono::steady_clock::now();
    beast::flat_buffer buffer;
    CHECK(client.read(buffer)); // any error: the server simply drops the connection
    CHECK(std::chrono::steady_clock::now() - start < 3s);
}

TEST_CASE("an invalid message after authentication closes the session") {
    const TestServer server;
    WsClient client{server};
    REQUIRE_FALSE(client.handshake_error());
    client.send(proto::encode_auth(kToken));

    beast::flat_buffer buffer;
    REQUIRE_FALSE(client.read(buffer)); // Hello
    buffer.clear();
    REQUIRE_FALSE(client.read(buffer)); // keyframe
    buffer.clear();

    client.ws().write(asio::buffer(std::string_view{"not a message"}));
    CHECK(client.read(buffer) == websocket::error::closed);
    CHECK(client.ws().reason().code == websocket::close_code::policy_error);
}

TEST_CASE("WebSocket upgrades from a foreign Origin are refused") {
    const TestServer server;

    SECTION("another website") {
        const WsClient client{server, "https://evil.example", server.host()};
        CHECK(client.handshake_error() == websocket::error::upgrade_declined);
        CHECK(client.response().result() == http::status::forbidden);
    }
    SECTION("no Origin header") {
        const WsClient client{server, std::nullopt, server.host()};
        CHECK(client.handshake_error() == websocket::error::upgrade_declined);
        CHECK(client.response().result() == http::status::forbidden);
    }
    SECTION("the right host on another port") {
        const WsClient client{server, "http://127.0.0.1:1", server.host()};
        CHECK(client.handshake_error() == websocket::error::upgrade_declined);
    }
}

TEST_CASE("requests with a foreign Host header are refused (DNS rebinding)") {
    const TestServer server;
    const std::string rebinding = "evil.example:" + std::to_string(server.port());

    const WsClient client{server, server.origin(), rebinding};
    CHECK(client.handshake_error() == websocket::error::upgrade_declined);
    CHECK(client.response().result() == http::status::forbidden);

    const auto res = http_request(server, http::verb::get, "/", rebinding);
    CHECK(res.result() == http::status::forbidden);
}

TEST_CASE("WebSocket upgrades are only accepted at /ws") {
    const TestServer server;
    const WsClient client{server, server.origin(), server.host(), "/other"};
    CHECK(client.handshake_error() == websocket::error::upgrade_declined);
    CHECK(client.response().result() == http::status::not_found);
}

TEST_CASE("static files are served with security headers") {
    const TestServer server;
    const auto res = http_request(server, http::verb::get, "/", server.host());
    CHECK(res.result() == http::status::ok);
    CHECK(res.body() == kIndex);
    CHECK(res[http::field::content_type] == "text/html; charset=utf-8");
    CHECK(res[http::field::content_security_policy].contains("default-src 'self'"));
    CHECK(res[http::field::x_content_type_options] == "nosniff");
    CHECK(res["Referrer-Policy"] == "no-referrer");
}

TEST_CASE("static file requests outside the web app get 404 or 405") {
    const TestServer server;
    CHECK(http_request(server, http::verb::get, "/missing.js", server.host()).result() ==
          http::status::not_found);
    CHECK(http_request(server, http::verb::get, "/../secret.txt", server.host()).result() ==
          http::status::not_found);
    CHECK(http_request(server, http::verb::post, "/", server.host()).result() ==
          http::status::method_not_allowed);
}
