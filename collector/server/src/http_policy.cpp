#include <procpolis/server/http_policy.hpp>

#include <procpolis/common/parse.hpp>

#include <algorithm>
#include <array>
#include <format>
#include <optional>
#include <utility>

namespace procpolis::server {

namespace {

constexpr std::array<std::string_view, 2> kLoopbackNames{"127.0.0.1", "localhost"};

struct HostPort {
    std::string_view name;
    std::uint16_t port{};
};

/// Splits "name:port". The port must be a plain decimal number that fits in 16 bits.
std::optional<HostPort> split_host_port(std::string_view host_port) noexcept {
    const auto colon = host_port.rfind(':');
    if (colon == std::string_view::npos || colon == 0) {
        return std::nullopt;
    }
    const auto port = common::parse_decimal<std::uint16_t>(host_port.substr(colon + 1));
    if (!port) {
        return std::nullopt;
    }
    return HostPort{.name = host_port.substr(0, colon), .port = *port};
}

bool is_loopback_name(std::string_view name) noexcept {
    return std::ranges::contains(kLoopbackNames, name);
}

} // namespace

bool host_allowed(std::string_view host, std::uint16_t port) noexcept {
    const auto parts = split_host_port(host);
    return parts && parts->port == port && is_loopback_name(parts->name);
}

bool is_loopback_origin(std::string_view origin) noexcept {
    constexpr std::string_view kScheme = "http://";
    if (!origin.starts_with(kScheme)) {
        return false;
    }
    const auto parts = split_host_port(origin.substr(kScheme.size()));
    return parts && parts->port != 0 && is_loopback_name(parts->name);
}

bool origin_allowed(std::string_view origin, std::uint16_t port,
                    std::span<const std::string> extra_origins) noexcept {
    constexpr std::string_view kScheme = "http://";
    if (origin.starts_with(kScheme) && host_allowed(origin.substr(kScheme.size()), port)) {
        return true;
    }
    return std::ranges::contains(extra_origins, origin);
}

std::string content_security_policy(std::uint16_t port) {
    // Everything comes from our own origin. The page may open exactly one kind of connection: the
    // WebSocket back to us. Trusted Types make any string-to-HTML sink (innerHTML and friends)
    // throw, as a second line behind the ESLint rule. The one policy allowed can only name the
    // worker that builds the houses (ADR 0038, web/src/scene/kit/workshop.ts).
    return std::format(
        "default-src 'self'; connect-src 'self' ws://127.0.0.1:{0} ws://localhost:{0}; "
        "img-src 'self' data:; object-src 'none'; base-uri 'none'; "
        "form-action 'none'; frame-ancestors 'none'; "
        "require-trusted-types-for 'script'; trusted-types procpolis-worker",
        port);
}

std::string_view content_type_for(std::string_view path) noexcept {
    constexpr std::array<std::pair<std::string_view, std::string_view>, 13> kTypes{{
        {".html", "text/html; charset=utf-8"},
        {".js", "text/javascript; charset=utf-8"},
        {".mjs", "text/javascript; charset=utf-8"},
        {".css", "text/css; charset=utf-8"},
        {".json", "application/json"},
        {".map", "application/json"},
        {".svg", "image/svg+xml"},
        {".png", "image/png"},
        {".ico", "image/x-icon"},
        {".wasm", "application/wasm"},
        {".otf", "font/otf"},
        {".woff2", "font/woff2"},
        {".txt", "text/plain; charset=utf-8"},
    }};
    for (const auto& [extension, type] : kTypes) {
        if (path.ends_with(extension)) {
            return type;
        }
    }
    return "application/octet-stream";
}

} // namespace procpolis::server
