#include <procpolis/server/http_policy.hpp>
#include <procpolis/server/options.hpp>

#include <procpolis/common/parse.hpp>

#include <format>

namespace procpolis::server {

namespace {

std::expected<std::uint16_t, std::string> parse_port(std::string_view text) {
    const auto port = common::parse_decimal<std::uint16_t>(text);
    if (!port) {
        return std::unexpected{std::format("invalid port: {}", text)};
    }
    return *port;
}

} // namespace

std::expected<Options, std::string> parse_options(std::span<const std::string_view> args) {
    Options options;
    for (std::size_t i = 0; i < args.size(); ++i) {
        const std::string_view arg = args[i];
        if (arg == "--help" || arg == "-h") {
            options.help = true;
            continue;
        }
        if (arg != "--port" && arg != "--root" && arg != "--web-root" && arg != "--record" &&
            arg != "--allow-origin") {
            return std::unexpected{std::format("unknown option: {}", arg)};
        }
        if (i + 1 == args.size()) {
            return std::unexpected{std::format("{} needs a value", arg)};
        }
        const std::string_view value = args[++i];
        if (arg == "--port") {
            auto port = parse_port(value);
            if (!port) {
                return std::unexpected{std::move(port.error())};
            }
            options.port = *port;
        } else if (arg == "--root") {
            options.roots.emplace_back(value);
        } else if (arg == "--web-root") {
            options.web_root = std::filesystem::path{value};
        } else if (arg == "--record") {
            options.record = std::filesystem::path{value};
        } else {
            if (!is_loopback_origin(value)) {
                return std::unexpected{std::format(
                    "--allow-origin takes a loopback origin such as http://127.0.0.1:5173, got: {}",
                    value)};
            }
            options.allow_origins.emplace_back(value);
        }
    }
    if (options.roots.empty() && !options.help) {
        return std::unexpected{"give at least one --root, the directory tree to show"};
    }
    return options;
}

std::string_view usage() noexcept {
    return "usage: procpolis-server --root DIR... [--port N] [--web-root DIR]\n"
           "                        [--record FILE] [--allow-origin ORIGIN]...\n"
           "\n"
           "  --root DIR             show this directory tree; repeat it for several trees\n"
           "  --port N               listen on 127.0.0.1:N (default 7407, 0 = any free port)\n"
           "  --web-root DIR         serve the built web app from DIR (e.g. web/dist)\n"
           "  --record FILE          also write everything the browser gets to FILE, which must "
           "not\n"
           "                         exist yet; it contains the names of all your files, so treat "
           "it\n"
           "                         as private. FILE itself does not appear in the city\n"
           "  --allow-origin ORIGIN  also accept WebSocket clients from ORIGIN, for the Vite dev\n"
           "                         server; loopback origins only (development only)\n"
           "  -h, --help             show this help\n";
}

} // namespace procpolis::server
