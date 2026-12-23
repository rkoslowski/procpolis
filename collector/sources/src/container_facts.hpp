#pragma once

#include <procpolis/sources/facts.hpp>
#include <procpolis/sources/flatpak.hpp>

#include <string>
#include <string_view>
#include <vector>

// The readers about compounds: containers, and later Flatpak apps (track R2, ADR 0029).

namespace procpolis::sources {

/// Running Podman containers, one item per container ID (facts "containers").
void read_containers(const SystemRoot& root, FactList& facts);

/// Running Flatpak apps and what they may do, one item per app (facts "flatpak apps").
void read_flatpak_apps(const SystemRoot& root, FactList& facts);

/// "a, b, c".
[[nodiscard]] std::string joined(const std::vector<std::string>& list);

/// What an app may do, whether it runs or is only installed.
void add_permissions(std::string_view item, const FlatpakInfo& info, FactList& facts);

} // namespace procpolis::sources
