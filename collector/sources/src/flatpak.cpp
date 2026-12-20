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

/// Flatpak's rule: letters, digits, '_', '-' and '.', at most 255.
bool is_app_name(std::string_view name) {
    constexpr std::size_t kMaxName = 255;
    return !name.empty() && name.size() <= kMaxName && std::ranges::all_of(name, [](char c) {
        return std::isalnum(static_cast<unsigned char>(c)) != 0 || c == '_' || c == '-' || c == '.';
    });
}

} // namespace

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
            // runtime/<id>/<arch>/<branch>
            take_until(value, "/");
            const auto id = take_until(value, "/");
            take_until(value, "/");
            info.runtime = std::string{id.substr(0, kMaxEntry)} + (value.empty() ? "" : " ") +
                           std::string{value.substr(0, kMaxEntry)};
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
    if (!is_app_name(info.app)) {
        return std::nullopt;
    }
    return info;
}

} // namespace procpolis::sources
