#include <procpolis/sources/flatpak.hpp>

#include "text.hpp"

#include <algorithm>
#include <cctype>

namespace procpolis::sources {

namespace {

constexpr std::size_t kMaxEntries = 64;
constexpr std::size_t kMaxEntry = 256;

/// "network;ipc;" as a list.
void add_list(std::vector<std::string>& list, std::string_view value) {
    while (!value.empty()) {
        const auto entry = take_until(value, ";");
        if (!entry.empty() && list.size() < kMaxEntries) {
            list.emplace_back(entry.substr(0, kMaxEntry));
        }
    }
}

/// The text behind a key in a GVariant dictionary: both end with a NUL, zeros fill up to the next
/// multiple of eight, and the type of the value ("s") follows after one more NUL.
std::string text_after(std::string_view bytes, std::string_view key) {
    constexpr std::string_view kNul{"\0", 1};
    constexpr std::size_t kAlignment = 8;
    const auto found = bytes.find(std::string{key} + '\0');
    if (found == std::string_view::npos) {
        return {};
    }
    const auto start = (found + key.size() + kAlignment) / kAlignment * kAlignment;
    if (start >= bytes.size()) {
        return {};
    }
    std::string_view rest = bytes.substr(start);
    const auto end = rest.find(kNul);
    if (end == std::string_view::npos ||
        !rest.substr(end + 1).starts_with(std::string_view{"\0s", 2})) {
        return {};
    }
    return std::string{rest.substr(0, std::min(end, kMaxEntry))};
}

} // namespace

bool is_flatpak_name(std::string_view name) {
    constexpr std::size_t kMaxName = 255;
    return !name.empty() && name.size() <= kMaxName && std::ranges::all_of(name, [](char c) {
        return std::isalnum(static_cast<unsigned char>(c)) != 0 || c == '_' || c == '-' || c == '.';
    });
}

std::string extended_ref(std::string_view metadata) {
    constexpr std::size_t kMaxRef = 1024;
    std::string_view section;
    while (!metadata.empty()) {
        const auto line = trim(take_until(metadata, "\n"));
        if (line.starts_with('[')) {
            section = line;
        } else if (section == "[ExtensionOf]" && line.starts_with("ref=")) {
            return std::string{trim(line.substr(4)).substr(0, kMaxRef)};
        }
    }
    return {};
}

Deployment parse_deployment(std::string_view bytes) {
    const auto origin = bytes.substr(0, bytes.find('\0'));
    return {.origin = is_flatpak_name(origin) ? std::string{origin} : std::string{},
            .name = text_after(bytes, "appdata-name"),
            .version = text_after(bytes, "appdata-version")};
}

std::optional<FlatpakInfo> parse_flatpak_info(std::string_view text) {
    if (text.size() > kMaxFlatpakInfo) {
        return std::nullopt;
    }
    FlatpakInfo info;
    std::string_view section;
    while (!text.empty()) {
        const auto line = trim(take_until(text, "\n"));
        if (line.empty() || line.starts_with('#')) {
            continue;
        }
        if (line.starts_with('[') && line.ends_with(']')) {
            section = line.substr(1, line.size() - 2);
            continue;
        }
        std::string_view value = line;
        const auto key = trim(take_until(value, "="));
        value = trim(value);
        if (section == "Application" && key == "name") {
            info.app = value;
        } else if (section == "Application" && key == "runtime") {
            // runtime/<id>/<arch>/<branch>, and without the first part in `metadata`
            if (value.starts_with("runtime/")) {
                take_until(value, "/");
            }
            const auto id = take_until(value, "/");
            take_until(value, "/");
            if (!value.empty()) { // otherwise it isn't such a name
                info.runtime = std::string{id.substr(0, kMaxEntry)} + ' ' +
                               std::string{value.substr(0, kMaxEntry)};
            }
        } else if (section == "Context") {
            if (key == "shared") {
                add_list(info.shared, value);
            } else if (key == "sockets") {
                add_list(info.sockets, value);
            } else if (key == "devices") {
                add_list(info.devices, value);
            } else if (key == "filesystems") {
                add_list(info.filesystems, value);
            }
        } else if ((section == "Session Bus Policy" || section == "System Bus Policy") &&
                   (value == "talk" || value == "own")) {
            auto& list = section == "Session Bus Policy" ? info.session_bus : info.system_bus;
            if (list.size() < kMaxEntries) {
                list.emplace_back(key.substr(0, kMaxEntry));
            }
        }
    }
    if (!is_flatpak_name(info.app)) {
        return std::nullopt;
    }
    return info;
}

} // namespace procpolis::sources
