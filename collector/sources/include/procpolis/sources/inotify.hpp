#pragma once

#include <cstdint>
#include <span>
#include <string_view>
#include <vector>

namespace procpolis::sources {

/// One event from an inotify descriptor. `name` points into the buffer it was parsed from.
struct InotifyEvent {
    int wd{};
    std::uint32_t mask{};
    /// Empty for an event about the watched directory itself.
    std::string_view name;
};

/// Splits what read() returned into events. Stops at the first record that doesn't fit.
[[nodiscard]] std::vector<InotifyEvent> parse_inotify_events(std::span<const char> buffer);

} // namespace procpolis::sources
