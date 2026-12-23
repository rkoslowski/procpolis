// End-to-end tests of the way from the sensor to the server (ADR 0018): first both sides in this
// process with a real socket in between, then the two programs as they are installed.

#include <procpolis/ipc/messages.hpp>
#include <procpolis/sensor/sensor.hpp>
#include <procpolis/server/sensor_link.hpp>
#include <procpolis/server/world_stream.hpp>

#include "temp_dir.hpp"

#include <boost/asio/co_spawn.hpp>
#include <boost/asio/io_context.hpp>

#include <catch2/catch_test_macros.hpp>

#include <fcntl.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <cerrno>
#include <chrono>
#include <csignal>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <format>
#include <fstream>
#include <functional>
#include <iterator>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace asio = boost::asio;
namespace fs = std::filesystem;
using namespace procpolis;
using namespace std::chrono_literals;

namespace {

/// The server's side: follows one connection and keeps the world.
class Follower {
public:
    explicit Follower(common::UniqueFd socket) : link_{loop_, std::move(socket), stream_} {}

    /// Runs until the connection ends and returns why. `on_scanned` may call stop().
    std::string run(std::chrono::milliseconds patience, const std::function<void()>& on_scanned) {
        std::string reason = "still connected";
        asio::co_spawn(loop_, link_.follow(on_scanned, patience),
                       [&](const std::exception_ptr& error, std::string why) {
                           if (error) {
                               std::rethrow_exception(error);
                           }
                           reason = std::move(why);
                           loop_.stop();
                       });
        loop_.run_for(20s);
        return reason;
    }

    void stop() { link_.stop(); }
    [[nodiscard]] proto::Snapshot state() const { return stream_.world().snapshot(); }

private:
    asio::io_context loop_{1};
    server::WorldStream stream_{loop_};
    server::SensorLink link_;
};

struct Pair {
    common::UniqueFd sensor;
    common::UniqueFd server;
};

Pair connected() {
    std::array<int, 2> fds{};
    REQUIRE(::socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, fds.data()) == 0);
    return {.sensor = common::UniqueFd{fds[0]}, .server = common::UniqueFd{fds[1]}};
}

void send(const common::UniqueFd& socket, const proto::Bytes& bytes) {
    REQUIRE(std::cmp_equal(::send(socket.get(), bytes.data(), bytes.size(), MSG_NOSIGNAL),
                           bytes.size()));
}

/// What the server says about a sensor that sends this and then hangs up.
std::string verdict(const std::vector<proto::Bytes>& messages) {
    auto [sensor, server] = connected();
    for (const auto& message : messages) {
        send(sensor, message);
    }
    sensor.reset();
    return Follower{std::move(server)}.run(5s, [] {});
}

} // namespace

TEST_CASE("the world arrives through a socket, without what is excluded") {
    const test::TempDir dir;
    const test::TempDir run;
    std::ofstream{dir / "seen.txt"} << "1";
    fs::create_directory(dir / "recordings");
    std::ofstream{dir / "recordings/self.ppr"} << "1";

    const auto listener = sensor::listen_at(run / "sensor.sock");
    REQUIRE(listener.has_value());
    auto socket = server::connect_to_sensor(run / "sensor.sock", 1s);
    REQUIRE(socket.has_value());
    auto connection = sensor::accept_server(listener->get(), ::getuid());
    auto files = sensor::open_files(std::array{dir.path()}, std::array{dir / "recordings"});
    REQUIRE(files.has_value());

    // Nothing can be sent to a sensor: the kernel refuses it.
    const char byte = 0;
    CHECK(::send(socket->get(), &byte, 1, MSG_NOSIGNAL) == -1);
    CHECK(errno == EPIPE);

    std::optional<Follower> follower{std::move(*socket)};
    sensor::Reports none;
    sources::InstalledSoftware software;
    std::jthread sensor{
        [&] { sensor::observe(connection.get(), std::move(*files), none, software); }};
    CHECK(follower->run(5s, [&] { follower->stop(); }).empty());
    {
        const auto state = follower->state();
        const auto has = [&](std::string_view name) {
            return std::ranges::contains(state.entities, name, &proto::FsEntity::name);
        };
        CHECK(has(dir.path().string()));
        CHECK(has("seen.txt"));
        CHECK_FALSE(has("recordings"));
        CHECK_FALSE(has("self.ppr"));
        CHECK_FALSE(state.mounts.empty());
    }
    // The sensor notices by itself that nobody listens any more.
    follower.reset();
    const auto start = std::chrono::steady_clock::now();
    sensor.join();
    CHECK(std::chrono::steady_clock::now() - start < 5s);
}

TEST_CASE("the server refuses a sensor that it can't understand") {
    const auto hello = ipc::encode(ipc::Hello{});
    const auto batch = ipc::encode(model::Batch{});
    CHECK(verdict({hello, batch, batch}) == "the sensor is gone");
    CHECK(verdict({}).contains("doesn't answer"));
    CHECK(verdict({ipc::encode(ipc::Hello{.schema_hash = 1})}).contains("another build"));
    CHECK(verdict({batch}).contains("another build"));
    CHECK(verdict({hello, hello}).contains("malformed"));
    CHECK(verdict({hello, proto::encode_hello()}).contains("malformed"));
    CHECK(verdict({hello, {0xff, 0xff, 0xff, 0xff}}) == "the sensor is gone"); // absurd length
}

TEST_CASE("the server doesn't wait forever for a sensor") {
    auto [sensor, server] = connected();
    Follower follower{std::move(server)};
    CHECK(follower.run(50ms, [] {}).contains("doesn't answer"));

    const test::TempDir run;
    const auto nobody = server::connect_to_sensor(run / "sensor.sock", 50ms);
    REQUIRE_FALSE(nobody.has_value());
    CHECK(nobody.error() == std::errc::no_such_file_or_directory);
    const auto endless = server::connect_to_sensor(std::string(200, 'x'), 50ms);
    REQUIRE_FALSE(endless.has_value());
    CHECK(endless.error() == std::errc::filename_too_long);
}

TEST_CASE("the sensor says which path is wrong") {
    const test::TempDir dir;
    const std::array<fs::path, 1> missing{dir / "missing"};
    const auto no_root = sensor::open_files(missing, {});
    REQUIRE_FALSE(no_root.has_value());
    CHECK(no_root.error().contains("--root"));
    const auto no_exclude = sensor::open_files(std::array{dir.path()}, missing);
    REQUIRE_FALSE(no_exclude.has_value());
    CHECK(no_exclude.error().contains("--exclude"));
}

namespace {

/// One of our programs, running. Its output goes to a file.
class Program {
public:
    Program(const fs::path& dir, std::string_view name, std::vector<std::string> args)
        : output_{dir / std::format("{}.log", name)} {
        args.insert(args.begin(), name == "procpolis-sensor" ? PROCPOLIS_SENSOR : PROCPOLIS_SERVER);
        std::vector<char*> argv;
        argv.reserve(args.size() + 1);
        for (std::string& arg : args) {
            argv.push_back(arg.data());
        }
        argv.push_back(nullptr);
        std::string runtime = "XDG_RUNTIME_DIR=" + dir.string();
        // The leak check looks into its own process, which the confined server forbids.
        std::string no_leak_check = "ASAN_OPTIONS=detect_leaks=0";
        std::array<char*, 3> environment{runtime.data(), no_leak_check.data(), nullptr};

        posix_spawn_file_actions_t actions{};
        ::posix_spawn_file_actions_init(&actions);
        ::posix_spawn_file_actions_addopen(&actions, STDOUT_FILENO, output_.c_str(),
                                           O_WRONLY | O_CREAT | O_TRUNC | O_APPEND, 0600);
        ::posix_spawn_file_actions_adddup2(&actions, STDOUT_FILENO, STDERR_FILENO);
        const int error = ::posix_spawn(&pid_, args[0].c_str(), &actions, nullptr, argv.data(),
                                        environment.data());
        ::posix_spawn_file_actions_destroy(&actions);
        REQUIRE(error == 0);
    }

    ~Program() {
        if (pid_ > 0) {
            ::kill(pid_, SIGKILL);
            ::waitpid(pid_, nullptr, 0);
        }
    }
    Program(const Program&) = delete;
    Program& operator=(const Program&) = delete;
    Program(Program&&) = delete;
    Program& operator=(Program&&) = delete;

    [[nodiscard]] std::string output() const { return read(output_); }

    /// Whether it writes this within some seconds.
    [[nodiscard]] bool says(std::string_view text) const {
        for (int i = 0; i < 1000; ++i) {
            if (output().contains(text)) {
                return true;
            }
            std::this_thread::sleep_for(10ms);
        }
        UNSCOPED_INFO(output());
        return false;
    }

    /// What the kernel knows about it, or nothing if we may not look.
    [[nodiscard]] std::string proc(std::string_view file) const {
        return read(std::format("/proc/{}/{}", pid_, file));
    }

    void send(int signal) const { ::kill(pid_, signal); }

    /// Waits until it ends and returns its exit code, or -1 if a signal ended it.
    int wait() {
        int status = 0;
        ::waitpid(std::exchange(pid_, 0), &status, 0);
        return WIFEXITED(status) ? WEXITSTATUS(status) : -1;
    }

private:
    static std::string read(const fs::path& path) {
        std::ifstream in{path, std::ios::binary};
        return {std::istreambuf_iterator<char>{in}, {}};
    }

    fs::path output_;
    pid_t pid_{0};
};

/// A folder to show, and one for the socket, the token and the output of the programs.
struct Stage {
    test::TempDir files;
    test::TempDir run;

    [[nodiscard]] std::vector<std::string> for_sensor() const {
        return {"--root", files.path().string(), "--socket", (run / "sensor.sock").string()};
    }
    [[nodiscard]] std::vector<std::string> for_server() const {
        return {"--port", "0", "--sensor", (run / "sensor.sock").string()};
    }
};

} // namespace

TEST_CASE("the server gives up its rights, and ends when the sensor does") {
    const Stage stage;
    Program sensor{stage.run.path(), "procpolis-sensor", stage.for_sensor()};
    Program server{stage.run.path(), "procpolis-server", stage.for_server()};
    REQUIRE(server.says("Open http://127.0.0.1:"));
    REQUIRE(sensor.says("scanned 1 directories"));
    CHECK(server.proc("status").contains("NoNewPrivs:\t1"));
    if (::getuid() != 0) {
        CHECK(server.proc("status").contains("CapEff:\t0000000000000000"));
        CHECK(sensor.proc("environ").contains("XDG_RUNTIME_DIR"));
        CHECK(server.proc("environ").empty()); // its memory, with the token, is out of reach
    }
    const auto token = stage.run / "procpolis/token";
    CHECK(fs::exists(token));

    sensor.send(SIGKILL);
    CHECK(sensor.wait() == -1);
    CHECK(server.wait() == 1);
    CHECK(server.output().contains("the sensor is gone"));
    CHECK_FALSE(fs::exists(token));
}

TEST_CASE("a sensor serves one server after the other") {
    const Stage stage;
    const Program sensor{stage.run.path(), "procpolis-sensor", stage.for_sensor()};
    for (int round = 0; round < 2; ++round) {
        Program server{stage.run.path(), "procpolis-server", stage.for_server()};
        REQUIRE(server.says("Open http://127.0.0.1:"));
        server.send(SIGTERM);
        CHECK(server.wait() == 0);
        CHECK(server.output().contains("shutting down"));
    }
}

TEST_CASE("a sensor has nothing to say to other users") {
    const Stage stage;
    auto args = stage.for_sensor();
    args.insert(args.end(), {"--user", std::to_string(::getuid() + 1)});
    const Program sensor{stage.run.path(), "procpolis-sensor", args};
    Program server{stage.run.path(), "procpolis-server", stage.for_server()};
    CHECK(server.wait() == 1);
    CHECK(server.output().contains("doesn't answer"));
    CHECK(sensor.says("refused a connection from user"));
}
