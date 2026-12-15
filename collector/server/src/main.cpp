// procpolis-server: serves the web app and streams the world model over a WebSocket.
//
// The roots are scanned once at startup. The access URL with the token is printed once to stdout,
// which is the terminal of the person who started the server; logs go to stderr and never contain
// the token.

#include <procpolis/server/options.hpp>
#include <procpolis/server/server.hpp>

#include <procpolis/common/files.hpp>
#include <procpolis/common/log.hpp>
#include <procpolis/common/token.hpp>
#include <procpolis/model/world.hpp>
#include <procpolis/sources/fs_scanner.hpp>

#include <boost/asio/io_context.hpp>
#include <boost/asio/signal_set.hpp>

#include <chrono>
#include <csignal>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <exception>
#include <filesystem>
#include <optional>
#include <print>
#include <span>
#include <string_view>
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

std::int64_t elapsed_ms(std::chrono::steady_clock::time_point since) {
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() -
                                                                 since)
        .count();
}

model::World scan_world(std::span<const sources::FsRoot> roots) {
    const auto start = std::chrono::steady_clock::now();
    model::World world;
    sources::ScanStats total;
    for (const sources::FsRoot& root : roots) {
        world.add_root(root.entry);
        const auto stats =
            sources::scan(root, [&](model::Listing listing) { world.apply(std::move(listing)); });
        total.directories += stats.directories;
        total.unreadable += stats.unreadable;
        total.failed += stats.failed;
    }
    // Counts only, no paths: they are personal data (CLAUDE.md).
    common::log_info("scanned {} entries in {} directories in {} ms ({} without permission, {} "
                     "failed)",
                     world.size(), total.directories, elapsed_ms(start), total.unreadable,
                     total.failed);
    return world;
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

    const auto roots = sources::open_roots(options->roots);
    if (!roots) {
        std::println(stderr, "procpolis-server: --root {}", roots.error());
        return 2;
    }
    const auto world = scan_world(*roots);
    const auto encode_start = std::chrono::steady_clock::now();
    auto keyframe = proto::encode_keyframe(0, world.entities());
    common::log_info("encoded the keyframe in {} messages in {} ms", keyframe.size(),
                     elapsed_ms(encode_start));

    boost::asio::io_context ioc{1};
    server::ServerConfig config;
    config.port = options->port;
    config.token = *token;
    config.extra_origins = options->allow_origins;
    server::Server server{ioc, std::move(config), std::move(files), std::move(keyframe)};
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
    ioc.run();

    if (token_file) {
        std::error_code ignored;
        std::filesystem::remove(*token_file, ignored);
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
