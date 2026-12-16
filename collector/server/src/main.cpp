// procpolis-server: serves the web app and streams the world model over a WebSocket.
//
// The roots are scanned at startup and followed from then on. The access URL with the token is
// printed once to stdout, which is the terminal of the person who started the server; logs go to
// stderr and never contain the token.

#include <procpolis/server/options.hpp>
#include <procpolis/server/recorder.hpp>
#include <procpolis/server/server.hpp>
#include <procpolis/server/world_stream.hpp>

#include <procpolis/common/files.hpp>
#include <procpolis/common/log.hpp>
#include <procpolis/common/token.hpp>
#include <procpolis/record/snapshot.hpp>
#include <procpolis/sources/facts.hpp>
#include <procpolis/sources/fs_source.hpp>
#include <procpolis/sources/mounts.hpp>
#include <procpolis/sources/processes.hpp>

#include <boost/asio/co_spawn.hpp>
#include <boost/asio/executor_work_guard.hpp>
#include <boost/asio/io_context.hpp>
#include <boost/asio/signal_set.hpp>

#include <sys/resource.h>

#include <chrono>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <exception>
#include <filesystem>
#include <functional>
#include <mutex>
#include <optional>
#include <print>
#include <span>
#include <stop_token>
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

/// Lets the process open as many descriptors as the administrator allows: following a directory
/// takes one. The default is 1024 on most systems, kept low only for programs that use select().
void raise_descriptor_limit() {
    rlimit limit{};
    if (::getrlimit(RLIMIT_NOFILE, &limit) == 0) {
        limit.rlim_cur = limit.rlim_max;
        ::setrlimit(RLIMIT_NOFILE, &limit); // best effort: with less, less of the city is live
    }
}

/// How often facts are read (ADR 0015).
constexpr std::chrono::seconds kVitalInterval{1};
constexpr std::chrono::seconds kSlowInterval{10};
/// How often all processes are looked at (ADR 0017).
constexpr std::chrono::milliseconds kProcessInterval{500};

void rethrow(const std::exception_ptr& error) {
    if (error) {
        std::rethrow_exception(error);
    }
}

/// Reads mounts and files once, calls `on_scanned`, then follows changes until `loop` is stopped.
void run_sources(sources::MountSource& mounts, sources::FsSource& source,
                 boost::asio::io_context& loop, const std::function<void()>& on_scanned,
                 const std::stop_token& stop) {
    mounts.read();
    boost::asio::co_spawn(loop, mounts.follow(), rethrow);
    boost::asio::co_spawn(loop, mounts.refresh(), rethrow);

    const auto start = std::chrono::steady_clock::now();
    const auto stats = source.scan(stop);
    const auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - start);
    // Counts only, no paths: they are personal data (CLAUDE.md).
    common::log_info("scanned {} directories in {} ms ({} without permission, {} failed)",
                     stats.directories, elapsed.count(), stats.unreadable, stats.failed);
    on_scanned();
    boost::asio::co_spawn(loop, source.follow(), rethrow);
    loop.run();
}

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

    auto roots = sources::open_roots(options->roots);
    if (!roots) {
        std::println(stderr, "procpolis-server: --root {}", roots.error());
        return 2;
    }
    raise_descriptor_limit();

    // One thread each for the network, the world model, the filesystem (ADR 0005, ADR 0013) and the
    // processes (ADR 0017), and two for facts (ADR 0015).
    // They share nothing and talk only by posting work to each other's io_context.
    boost::asio::io_context model_loop{1};
    boost::asio::io_context fs_loop{1};
    server::WorldStream stream{model_loop};
    const auto sink = [&](model::Batch batch) { stream.post(std::move(batch)); };
    sources::MountSource mounts{sink};
    sources::FsSource source{std::move(*roots), sink};
    const sources::SystemRoot system;

    std::optional<server::Recorder> recorder;
    if (options->record) {
        auto file = common::create_private_file(*options->record);
        if (!file) {
            std::println(stderr, "procpolis-server: --record {}: {}", options->record->string(),
                         file.error().message());
            return 2;
        }
        source.ignore(file->get());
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

    const auto token_file = token_path();
    if (token_file) {
        if (auto written = common::write_private_file(*token_file, *token); !written) {
            common::log_error("cannot write the token file: {}", written.error().message());
            return 1;
        }
    }

    common::log_info("listening on 127.0.0.1:{}", *port);
    if (!options->allow_origins.empty()) {
        common::log_info("development mode: extra WebSocket origins are allowed");
    }
    std::println("Open http://127.0.0.1:{}/#t={}", *port, *token);
    std::fflush(stdout);

    boost::asio::signal_set signals{ioc, SIGINT, SIGTERM};
    signals.async_wait([&](const boost::system::error_code&, int) {
        common::log_info("shutting down");
        server.stop();
        ioc.stop();
    });

    // An exception on another thread would end the process without a word. Instead it stops the
    // main loop and is thrown again from here.
    std::mutex failure_mutex;
    std::exception_ptr failure;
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
        std::jthread fs_thread{[&](const std::stop_token& stop) {
            guarded([&] { run_sources(mounts, source, fs_loop, on_scanned, stop); });
        }};
        const auto follow = [&](auto readers, auto interval) {
            return std::jthread{[&, readers, interval](const std::stop_token& stop) {
                guarded([&] { sources::follow_facts(system, readers, interval, sink, stop); });
            }};
        };
        std::jthread vital_thread = follow(sources::vital_facts(), kVitalInterval);
        std::jthread slow_thread = follow(sources::slow_facts(), kSlowInterval);
        std::jthread process_thread{[&](const std::stop_token& stop) {
            guarded([&] { sources::follow_processes(system, kProcessInterval, sink, stop); });
        }};
        ioc.run();
        // In the direction of the data, so that everything seen so far is still recorded.
        fs_thread.request_stop();
        vital_thread.request_stop();
        slow_thread.request_stop();
        process_thread.request_stop();
        fs_loop.stop();
        fs_thread.join();
        vital_thread.join();
        slow_thread.join();
        process_thread.join();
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
    return 0;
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
