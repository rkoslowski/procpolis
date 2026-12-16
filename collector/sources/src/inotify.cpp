#include <procpolis/sources/inotify.hpp>

#include <sys/inotify.h>

#include <cstring>

namespace procpolis::sources {

std::vector<InotifyEvent> parse_inotify_events(std::span<const char> buffer) {
    std::vector<InotifyEvent> events;
    while (buffer.size() >= sizeof(inotify_event)) {
        // Copied out, not cast: the buffer holds chars, and the header may be unaligned in a test.
        inotify_event header{};
        std::memcpy(&header, buffer.data(), sizeof header);
        buffer = buffer.subspan(sizeof header);
        if (header.len > buffer.size()) {
            break;
        }
        // The name is padded with NULs up to `len`.
        std::string_view name{buffer.data(), header.len};
        name = name.substr(0, name.find('\0'));
        events.push_back({.wd = header.wd, .mask = header.mask, .name = name});
        buffer = buffer.subspan(header.len);
    }
    return events;
}

} // namespace procpolis::sources
