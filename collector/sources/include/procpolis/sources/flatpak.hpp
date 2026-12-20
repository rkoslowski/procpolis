#pragma once

#include <cstddef>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

// Flatpak apps (track R2, ADR 0029). Flatpak writes /.flatpak-info into each app's sandbox: which
// app it is, and what it was allowed. The app sees it read-only; its owner, the person who started
// it, can write it from outside, so it is still hostile input to the sensor.

namespace procpolis::sources {

/// Real ones have 2 to 4 KiB.
inline constexpr std::size_t kMaxFlatpakInfo = std::size_t{64} << 10U;

struct FlatpakInfo {
    /// "org.example.App".
    std::string app;
    /// "org.freedesktop.Platform 26.08".
    std::string runtime;
    /// The [Context] lists: "network", "ipc"; "wayland", "x11"; "dri", "all"; "home", "host", ...
    std::vector<std::string> shared;
    std::vector<std::string> sockets;
    std::vector<std::string> devices;
    std::vector<std::string> filesystems;
    /// Names on the message buses it may talk to or own.
    std::vector<std::string> session_bus;
    std::vector<std::string> system_bus;

    bool operator==(const FlatpakInfo&) const = default;
};

/// Nothing without a valid app name. Lists keep at most 64 entries of at most 256 bytes.
[[nodiscard]] std::optional<FlatpakInfo> parse_flatpak_info(std::string_view text);

} // namespace procpolis::sources
