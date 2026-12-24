// procpolis-server: serves the web app and streams the world model over a WebSocket.
//
// It knows nothing about the system but what procpolis-sensor tells it, and can't find out: before
// it listens to anybody, it gives up its rights (ADR 0018). The access URL with the token is
// printed once to stdout, which is the terminal of the person who started the server; logs go to
// stderr and never contain the token.

#include <procpolis/server/confinement.hpp>
#include <procpolis/server/options.hpp>
#include <procpolis/server/recorder.hpp>
#include <procpolis/server/sensor_link.hpp>
#include <procpolis/server/server.hpp>
#include <procpolis/server/world_stream.hpp>

#include <procpolis/common/files.hpp>
#include <procpolis/common/log.hpp>
#include <procpolis/common/token.hpp>
#include <procpolis/record/snapshot.hpp>

#include <boost/asio/co_spawn.hpp>
#include <boost/asio/executor_work_guard.hpp>
#include <boost/asio/io_context.hpp>
#include <boost/asio/post.hpp>
#include <boost/asio/signal_set.hpp>

#include <chrono>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <exception>
#include <filesystem>
#include <mutex>
#include <optional>
#include <print>
#include <span>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace {

using namespace procpolis;

/// $XDG_RUNTIME_DIR/procpolis/token: a tmpfs only this user can read, cleared at logout.
std::optional<std::filesystem::path> token_path() {
    const char* runtime_dir =
        std::getenv("XDG_RUNTIME_DIR"); // NOLINT(concurrency-mt-unsafe): single-threaded here
    if (runtime_dir == nullptr || *runtime_dir == '\0') {
        return std::nullopt;
    }
    return std::filesystem::path{runtime_dir} / "procpolis" / "token";
}

/// How long to wait for a sensor that was started together with us, and for its first words.
constexpr std::chrono::seconds kSensorPatience{5};

int run(std::span<const std::string_view> args) {
    auto options = server::parse_options(args);
    if (!options) {
        std::print(stderr, "procpolis-server: {}\n\n{}", options.error(), server::usage());
        return 2;
    }
    if (options->help) {
        std::print("{}", server::usage());
        return 0;
    }

    auto token = common::make_token();
    if (!token) {
        common::log_error("cannot create a token: {}", token.error().message());
        return 1;
    }

    server::StaticFiles files;
    if (options->web_root) {
        auto loaded = server::StaticFiles::load(*options->web_root);
        if (!loaded) {
            common::log_error("cannot load the web app: {}", loaded.error().message());
            return 1;
        }
        files = std::move(*loaded);
    } else {
        common::log_info("no --web-root given: only the WebSocket is served");
    }

    auto sensor = server::connect_to_sensor(options->sensor, kSensorPatience);
    if (!sensor) {
        std::println(stderr, "procpolis-server: no sensor at {}: {}", options->sensor.string(),
                     sensor.error().message());
        return 1;
    }

    // One thread each for the network, the world model and the recording (ADR 0005). They share
    // nothing and talk only by posting work to each other's io_context.
    boost::asio::io_context model_loop{1};
    server::WorldStream stream{model_loop};
    server::SensorLink link{model_loop, std::move(*sensor), stream};

    std::optional<server::Recorder> recorder;
    if (options->record) {
        auto file = common::create_private_file(*options->record);
        if (!file) {
            std::println(stderr, "procpolis-server: --record {}: {}", options->record->string(),
                         file.error().message());
            return 2;
        }
        recorder.emplace(std::move(*file), stream);
    }

    boost::asio::io_context ioc{1};
    server::ServerConfig config;
    config.port = options->port;
    config.token = *token;
    config.extra_origins = options->allow_origins;
    server::Server server{ioc, std::move(config), std::move(files), stream};
    const auto port = server.start();
    if (!port) {
        common::log_error("cannot listen on 127.0.0.1:{}: {}", options->port,
                          port.error().message());
        return 1;
    }

    // Before the token file is there and the address is known, so that both always end tidily.
    boost::asio::signal_set signals{ioc, SIGINT, SIGTERM};
    signals.async_wait([&](const boost::system::error_code&, int) {
        common::log_info("shutting down");
        server.stop();
        ioc.stop();
    });

    const auto token_file = token_path();
    if (token_file) {
        if (auto written = common::write_private_file(*token_file, *token); !written) {
            common::log_error("cannot write the token file: {}", written.error().message());
            return 1;
        }
    }

    // Everything is open that will ever be needed. From here on, the world outside gets in.
    const auto token_dir =
        token_file.transform([](const std::filesystem::path& path) { return path.parent_path(); });
    if (const auto confined = server::confine(token_dir); !confined) {
        common::log_error("cannot give up the rights of the server: {}",
                          confined.error().message());
        return 1;
    }

    common::log_info("listening on 127.0.0.1:{}", *port);
    if (!options->allow_origins.empty()) {
        common::log_info("development mode: extra WebSocket origins are allowed");
    }
    std::println("Open http://127.0.0.1:{}/#t={}", *port, *token);
    std::fflush(stdout);

    // An exception on another thread would end the process without a word. Instead it stops the
    // main loop and is thrown again from here.
    std::mutex failure_mutex;
    std::exception_ptr failure;
    bool sensor_lost = false; // only for the thread of `ioc`
    const auto guarded = [&](const auto& work) {
        try {
            work();
        } catch (...) {
            const std::scoped_lock lock{failure_mutex};
            failure = std::current_exception();
            ioc.stop();
            if (recorder) {
                recorder->stop(); // the stream may be dead, so finish() could wait forever
            }
        }
    };
    {
        const auto keep_running = boost::asio::make_work_guard(model_loop);
        const std::jthread model_thread{[&] { guarded([&] { model_loop.run(); }); }};
        std::jthread record_thread;
        if (recorder) {
            record_thread = std::jthread{[&] { guarded([&] { recorder->run(); }); }};
        }
        const auto on_scanned = [&] {
            if (recorder) {
                recorder->start(); // only now, so that it begins with the whole city
            }
        };
        const auto on_sensor_end = [&](const std::exception_ptr& error, std::string reason) {
            if (error) {
                std::rethrow_exception(error);
            }
            if (reason.empty()) {
                return; // we hung up ourselves
            }
            boost::asio::post(ioc, [&, reason = std::move(reason)] {
                common::log_error("{}", reason);
                sensor_lost = true;
                server.stop();
                ioc.stop();
            });
        };
        boost::asio::co_spawn(model_loop, link.follow(on_scanned, kSensorPatience), on_sensor_end);
        ioc.run();
        // In the direction of the data, so that everything seen so far is still recorded.
        link.stop();
        if (recorder) {
            recorder->finish();
            record_thread.join();
        }
        model_loop.stop();
    } // joins the model thread

    if (token_file) {
        std::error_code ignored;
        std::filesystem::remove(*token_file, ignored);
    }
    if (failure) {
        std::rethrow_exception(failure);
    }
    if (recorder) {
        common::log_info("recording finished, state {:016x} (compare with procpolis-inspect)",
                         record::state_hash(stream.world().snapshot()));
    }
    return sensor_lost ? 1 : 0;
}

} // namespace

int main(int argc, char** argv) {
    try {
        const std::span raw{argv, static_cast<std::size_t>(argc)};
        const std::vector<std::string_view> args(std::next(raw.begin()), raw.end());
        return run(args);
    } catch (const std::exception& e) {
        // Startup errors and programmer errors end up here (CLAUDE.md).
        // fputs, not println: nothing in a last-resort handler may throw again.
        std::fputs("procpolis-server: fatal: ", stderr);
        std::fputs(e.what(), stderr);
        std::fputs("\n", stderr);
        return 1;
    } catch (...) {
        std::fputs("procpolis-server: fatal: unknown exception\n", stderr);
        return 1;
    }
}
