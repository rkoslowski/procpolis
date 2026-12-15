#pragma once

#include <cstdint>
#include <span>
#include <string>
#include <string_view>

namespace procpolis::server {

/// Is the Host header one of ours? Accepts `127.0.0.1:PORT` and `localhost:PORT` only.
///
/// Defense against DNS rebinding: a hostile page can make its own domain resolve to 127.0.0.1,
/// but the browser still sends that domain in the Host header (ADR 0006).
[[nodiscard]] bool host_allowed(std::string_view host, std::uint16_t port) noexcept;

/// Is the Origin header of a WebSocket upgrade one of ours, or one admitted with --allow-origin?
///
/// Defense against cross-site WebSocket hijacking: browsers let any page open a WebSocket to any
/// address, but they always send the page's origin, which a page can't forge. A missing Origin is
/// rejected too (ADR 0006).
[[nodiscard]] bool origin_allowed(std::string_view origin, std::uint16_t port,
                                  std::span<const std::string> extra_origins) noexcept;

/// Is `origin` acceptable for --allow-origin? Only plain-HTTP loopback origins with a port, such as
/// `http://127.0.0.1:5173`, so the flag can never open the stream to a real website.
[[nodiscard]] bool is_loopback_origin(std::string_view origin) noexcept;

/// The Content-Security-Policy header for pages served from `port`.
[[nodiscard]] std::string content_security_policy(std::uint16_t port);

/// The Content-Type for a served path, chosen from its extension.
[[nodiscard]] std::string_view content_type_for(std::string_view path) noexcept;

} // namespace procpolis::server
