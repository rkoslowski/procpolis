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
/// Also reads the `metadata` of an installed app, which has the same sections.
[[nodiscard]] std::optional<FlatpakInfo> parse_flatpak_info(std::string_view text);

/// Flatpak's rule for names: letters, digits, '_', '-' and '.', at most 255.
[[nodiscard]] bool is_flatpak_name(std::string_view name);

/// What an add-on (translations, codecs, drivers) belongs to, from its `metadata`:
/// "app/org.example.App/x86_64/stable". Empty for everything else.
[[nodiscard]] std::string extended_ref(std::string_view metadata);

/// Whether this is the `metadata` of a runtime or an SDK: those name themselves as what they are
/// built on. Flatpak keeps add-ons in the same folder, and some don't say what they belong to.
[[nodiscard]] bool is_runtime(std::string_view metadata);

/// What Flatpak noted when it installed something (the file `deploy`).
struct Deployment {
    /// Where it came from: "flathub".
    std::string origin;
    /// For people: "Notes".
    std::string name;
    std::string version;

    bool operator==(const Deployment&) const = default;
};
/// `deploy` is a GVariant, a binary format of GLib. Only the origin, which comes first, and two
/// texts of its dictionary are looked up; what doesn't look as expected is left out.
[[nodiscard]] Deployment parse_deployment(std::string_view bytes);

} // namespace procpolis::sources
