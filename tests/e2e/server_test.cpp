// End-to-end tests: the real server on an ephemeral loopback port, in its own thread, driven by
// a plain synchronous Beast client, the way a browser (or an attacker's page) would talk to it.

#include <procpolis/proto/messages.hpp>
#include <procpolis/server/server.hpp>
#include <procpolis/server/static_files.hpp>
#include <procpolis/server/world_stream.hpp>
#include <procpolis/sources/fs_source.hpp>

#include "temp_dir.hpp"

#include <boost/asio/co_spawn.hpp>
#include <boost/asio/detached.hpp>
#include <boost/asio/executor_work_guard.hpp>
#include <boost/asio/io_context.hpp>
#include <boost/asio/ip/tcp.hpp>
#include <boost/beast/core/flat_buffer.hpp>
#include <boost/beast/http.hpp>
#include <boost/beast/websocket.hpp>

#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <map>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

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

void write(const std::filesystem::path& path, std::string_view content) {
    std::ofstream out{path, std::ios::binary};
    out << content;
}

class TestServer {
public:
    explicit TestServer(std::chrono::milliseconds auth_timeout = 5s,
                        std::size_t max_queued_bytes = std::size_t{8} << 20U) {
        write(web_ / "index.html", kIndex);
        write(outside_ / "secret.txt", "secret");
        auto files = procpolis::server::StaticFiles::load(web_.path());
        REQUIRE(files.has_value());
        // The world is the web root's own tree: one directory with index.html in it.
        auto roots = procpolis::sources::open_roots(std::array{web_.path()});
        REQUIRE(roots.has_value());
        source_.emplace(std::move(*roots),
                        [this](procpolis::model::Batch batch) { stream_.post(std::move(batch)); });
        source_->scan({});
        asio::co_spawn(fs_loop_, source_->follow(), asio::detached);

        procpolis::server::ServerConfig config;
        config.port = 0;
        config.token = kToken;
        config.auth_timeout = auth_timeout;
        config.max_queued_bytes = max_queued_bytes;
        server_.emplace(ioc_, std::move(config), std::move(*files), stream_);
        const auto port = server_->start();
        REQUIRE(port.has_value());
        port_ = *port;
        threads_.emplace_back([this] { ioc_.run(); });
        threads_.emplace_back([this] { model_loop_.run(); });
        threads_.emplace_back([this] { fs_loop_.run(); });
    }

    ~TestServer() {
        for (auto* loop : {&ioc_, &model_loop_, &fs_loop_}) {
            loop->stop();
        }
        threads_.clear(); // joins
    }

    TestServer(const TestServer&) = delete;
    TestServer& operator=(const TestServer&) = delete;
    TestServer(TestServer&&) = delete;
    TestServer& operator=(TestServer&&) = delete;

    /// The directory the city shows.
    [[nodiscard]] const std::filesystem::path& root() const { return web_.path(); }
    [[nodiscard]] std::uint16_t port() const { return port_; }
    [[nodiscard]] std::string host() const { return "127.0.0.1:" + std::to_string(port_); }
    [[nodiscard]] std::string origin() const { return "http://" + host(); }

private:
    procpolis::test::TempDir outside_;
    procpolis::test::TempDir web_;
    asio::io_context ioc_{1};
    asio::io_context model_loop_{1};
    asio::io_context fs_loop_{1};
    asio::executor_work_guard<asio::io_context::executor_type> keep_running_{
        model_loop_.get_executor()};
    procpolis::server::WorldStream stream_{model_loop_};
    std::optional<procpolis::sources::FsSource> source_;
    std::optional<procpolis::server::Server> server_;
    std::uint16_t port_{};
    std::vector<std::jthread> threads_;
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
    CHECK(proto::FrameFlags{frame->flags()} ==
          (proto::FrameFlags::Keyframe | proto::FrameFlags::KeyframeEnd));
    REQUIRE(frame->fs_creates() != nullptr);
    CHECK(frame->fs_creates()->ids()->size() == 2); // the directory and index.html
    REQUIRE(frame->fs_coverage() != nullptr);
    CHECK_FALSE(frame->fs_coverage()->scanning());
    CHECK(frame->fs_coverage()->unwatched() == 0);

    client.ws().close(websocket::close_code::normal);
}

namespace {

/// Follows the stream like the browser does.
class CityClient {
public:
    explicit CityClient(const TestServer& server) : client_{server} {
        REQUIRE_FALSE(client_.handshake_error());
        client_.send(proto::encode_auth(kToken));
        beast::flat_buffer buffer;
        REQUIRE_FALSE(client_.read(buffer)); // Hello
    }

    /// Reads and applies one frame.
    void read_frame() {
        beast::flat_buffer buffer;
        REQUIRE_FALSE(client_.read(buffer));
        const auto* frame = decode_or_fail(buffer)->body_as_Frame();
        REQUIRE(frame != nullptr);
        const bool keyframe = (proto::FrameFlags{frame->flags()} & proto::FrameFlags::Keyframe) !=
                              proto::FrameFlags{};
        if (keyframe && !in_keyframe_) {
            names_.clear();
            ++keyframes_;
        }
        in_keyframe_ = keyframe && (proto::FrameFlags{frame->flags()} &
                                    proto::FrameFlags::KeyframeEnd) == proto::FrameFlags{};
        if (const auto* fs = frame->fs_creates(); fs != nullptr) {
            for (flatbuffers::uoffset_t i = 0; i < fs->ids()->size(); ++i) {
                const auto begin = fs->name_offsets()->Get(i);
                const auto end = fs->name_offsets()->Get(i + 1);
                names_[fs->ids()->Get(i)] =
                    std::string(fs->names()->begin() + begin, fs->names()->begin() + end);
            }
        }
        if (const auto* deletes = frame->fs_deletes(); deletes != nullptr) {
            for (const auto id : *deletes) {
                names_.erase(id);
            }
        }
    }

    [[nodiscard]] bool knows(std::string_view name) const {
        return std::ranges::any_of(names_, [&](const auto& item) { return item.second == name; });
    }
    [[nodiscard]] int keyframes() const { return keyframes_; }

private:
    WsClient client_;
    std::map<std::uint32_t, std::string> names_;
    int keyframes_{0};
    bool in_keyframe_{false};
};

} // namespace

TEST_CASE("a file created on disk reaches a connected client, and so does its end") {
    const TestServer server;
    CityClient client{server};
    client.read_frame();
    CHECK(client.knows("index.html"));
    CHECK_FALSE(client.knows("new.txt"));

    write(server.root() / "new.txt", "hello");
    while (!client.knows("new.txt")) {
        client.read_frame();
    }
    std::filesystem::remove(server.root() / "new.txt");
    while (client.knows("new.txt")) {
        client.read_frame();
    }
    CHECK(client.keyframes() == 1);
}

TEST_CASE("a client that falls behind recovers through a new keyframe") {
    // No room for even one live frame: the client is behind after every change.
    const TestServer server{5s, 1};
    CityClient client{server};
    client.read_frame();
    for (const auto* name : {"one", "two", "three"}) {
        write(server.root() / name, "");
        while (!client.knows(name)) {
            client.read_frame();
        }
    }
    CHECK(client.keyframes() >= 4);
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
