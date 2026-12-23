#include "container_facts.hpp"

#include <procpolis/sources/containers.hpp>
#include <procpolis/sources/flatpak.hpp>

#include "text.hpp"

#include <algorithm>
#include <array>
#include <format>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace procpolis::sources {

namespace {

using proto::FactUnit;

constexpr std::size_t kMaxContainers = 256;

/// The real user of a process, from its status file.
std::optional<std::uint32_t> owner_of(const SystemRoot& root, const std::string& pid) {
    // A line break in front, so that the first line is found like the others.
    const auto status = '\n' + root.read(std::format("proc/{}/status", pid)).value_or("");
    const auto line = status.find("\nUid:");
    if (line == std::string::npos) {
        return std::nullopt;
    }
    std::string_view rest = std::string_view{status}.substr(line + 5);
    const auto uid = to_number(take_word(rest));
    return uid ? std::optional{static_cast<std::uint32_t>(*uid)} : std::nullopt;
}

std::string_view kind_name(ContainerKind kind) {
    switch (kind) {
    case ContainerKind::Toolbox:
        return "toolbox";
    case ContainerKind::Distrobox:
        return "distrobox";
    case ContainerKind::Container:
        break;
    }
    return "container";
}

std::string folders_text(const std::vector<HostFolder>& folders) {
    std::string text;
    for (const HostFolder& folder : folders) {
        text += std::format("{} → {}{}\n", folder.source, folder.destination,
                            folder.read_only ? " (read-only)" : "");
    }
    return text;
}

} // namespace

std::string joined(const std::vector<std::string>& list) {
    std::string text;
    for (const std::string& entry : list) {
        text += (text.empty() ? "" : ", ") + entry;
    }
    return text;
}

void add_permissions(std::string_view item, const FlatpakInfo& info, FactList& facts) {
    facts.text(item, "shared", joined(info.shared));
    facts.text(item, "sockets", joined(info.sockets));
    facts.text(item, "devices", joined(info.devices));
    facts.text(item, "files", joined(info.filesystems));
    facts.text(item, "session bus", joined(info.session_bus));
    facts.text(item, "system bus", joined(info.system_bus));
}

void read_containers(const SystemRoot& root, FactList& facts) {
    std::set<std::string, std::less<>> seen;
    std::map<std::string, std::vector<ContainerImage>, std::less<>> images; // by storage folder
    std::map<std::string, std::vector<Layer>, std::less<>> layers;          // by storage folder
    std::vector<std::string> conmons;
    std::vector<NetworkHelper> helpers;
    for (const std::string& pid : root.folders("proc")) {
        if (!to_number(pid)) {
            continue;
        }
        const auto comm = root.read_word(std::format("proc/{}/comm", pid));
        if (comm == "conmon") {
            conmons.push_back(pid);
        } else if (auto helper = parse_network_helper(
                       comm, root.read(std::format("proc/{}/cmdline", pid)).value_or(""))) {
            helpers.push_back(std::move(*helper));
        }
    }
    for (const std::string& pid : conmons) {
        const auto conmon =
            parse_conmon(root.read(std::format("proc/{}/cmdline", pid)).value_or(""));
        const auto owner = owner_of(root, pid);
        if (!conmon || conmon->exec || !owner || !conmon->bundle.starts_with('/') ||
            seen.size() >= kMaxContainers || !seen.emplace(conmon->id).second) {
            continue;
        }
        const std::string& id = conmon->id;
        facts.text(id, "name", conmon->name);
        facts.number(id, "user", *owner);
        // The paths come from a command line that its owner wrote. Only files of that owner are
        // read, so nobody learns from the sensor what they couldn't read themselves.
        const auto config_text =
            root.read_owned(conmon->bundle.substr(1) + "/config.json", *owner, kMaxContainerFile);
        const auto config = parse_container_config(
            config_text.value_or(""),
            std::array<std::string_view, 2>{conmon->storage, conmon->runroot});
        if (!config) {
            facts.text(id, "kind", "container");
            continue;
        }
        if (conmon->storage.starts_with('/')) {
            const auto folder =
                std::format("{}/{}-containers", conmon->storage.substr(1), conmon->driver);
            if (!images.contains(folder)) {
                // Containers started with --rm are listed apart, in volatile-containers.json.
                auto& known = images[folder];
                for (const std::string_view list :
                     {"containers.json", "volatile-containers.json"}) {
                    auto more =
                        parse_container_images(root.read_owned(std::format("{}/{}", folder, list),
                                                               *owner, kMaxContainerFile)
                                                   .value_or(""));
                    known.insert(known.end(), more.begin(), more.end());
                }
            }
            const auto& known = images[folder];
            const auto found = std::ranges::find(known, id, &ContainerImage::id);
            if (found != known.end()) {
                facts.text(id, "image", found->image);
                facts.text(id, "image ID", found->image_id);
            }
            if (found != known.end() && !found->layer.empty()) {
                const auto layers_folder =
                    std::format("{}/{}-layers", conmon->storage.substr(1), conmon->driver);
                if (!layers.contains(layers_folder)) {
                    auto& all = layers[layers_folder];
                    for (const std::string_view list : {"layers.json", "volatile-layers.json"}) {
                        auto more =
                            parse_layers(root.read_owned(std::format("{}/{}", layers_folder, list),
                                                         *owner, kMaxLayerFile)
                                             .value_or(""));
                        all.insert(all.end(), more.begin(), more.end());
                    }
                }
                const auto chain = layers_below(layers[layers_folder], found->layer);
                if (chain.count > 0) {
                    facts.number(id, "image layers", static_cast<double>(chain.count));
                    facts.number(id, "image size", static_cast<double>(chain.size),
                                 FactUnit::Bytes);
                }
                // Overlay: the image's layers below, read-only; what changes goes to its own.
                facts.text(
                    id, "writes go to",
                    std::format("{}/{}/{}/diff", conmon->storage, conmon->driver, found->layer));
            }
        }
        facts.text(id, "kind", kind_name(config->kind));
        // A Quadlet: conmon runs in a service that Quadlet's generator wrote.
        if (const auto service =
                service_of(root.read(std::format("proc/{}/cgroup", pid)).value_or(""));
            !service.empty()) {
            const auto generated =
                *owner == 0 ? root.read(std::format("run/systemd/generator/{}", service))
                            : root.read_owned(
                                  std::format("run/user/{}/systemd/generator/{}", *owner, service),
                                  *owner, kMaxContainerFile);
            if (const auto source = quadlet_source(generated.value_or("")); !source.empty()) {
                facts.text(id, "unit", service);
                facts.text(id, "declared in", source);
            }
        }
        facts.text(id, "privileged", config->privileged ? "yes" : "no");
        const auto own = joined(config->own_namespaces);
        facts.text(id, "own namespaces", own.empty() ? "none" : own);
        facts.text(id, "joined namespaces", joined(config->joined_namespaces));
        const auto& spaces = config->own_namespaces;
        if (std::ranges::find(spaces, "network") != spaces.end()) {
            // pasta and slirp4netns name the namespace they serve on their command line.
            const auto helper = std::ranges::find_if(helpers, [&](const NetworkHelper& each) {
                return !config->network_path.empty() &&
                       std::ranges::find(each.paths, config->network_path) != each.paths.end();
            });
            facts.text(id, "network",
                       helper != helpers.end()        ? helper->tool
                       : config->network_path.empty() ? "none"
                                                      : "bridge");
            if (helper != helpers.end()) {
                facts.text(id, "ports from the host", helper->ports);
            }
        } else {
            const auto& joins = config->joined_namespaces;
            facts.text(id, "network",
                       std::ranges::find(joins, "network") != joins.end() ? "another container's"
                                                                          : "the host's");
        }
        if (config->root_is) {
            facts.number(id, "root is host user", *config->root_is);
        }
        facts.number(id, "rights", static_cast<double>(config->rights));
        facts.text(id, "seccomp", config->seccomp ? "yes" : "no");
        facts.text(id, "SELinux", config->selinux_label.empty() ? "none" : config->selinux_label);
        facts.text(id, "host folders", folders_text(config->host_folders));
    }
}

void read_flatpak_apps(const SystemRoot& root, FactList& facts) {
    constexpr std::size_t kMaxApps = 256;
    constexpr std::string_view kScope = "app-flatpak-";
    std::set<std::string, std::less<>> scopes;
    std::set<std::string, std::less<>> apps;
    for (const std::string& pid : root.folders("proc")) {
        if (!to_number(pid)) {
            continue;
        }
        // The desktop starts each app in a scope "app-flatpak-<app>-<number>.scope".
        const auto cgroup = root.read(std::format("proc/{}/cgroup", pid)).value_or("");
        const auto start = cgroup.find(kScope);
        const auto end = cgroup.find(".scope", start);
        if (start == std::string::npos || end == std::string::npos) {
            continue;
        }
        const auto scope = cgroup.substr(start, end - start);
        const auto owner = owner_of(root, pid);
        if (scopes.contains(scope) || !owner || apps.size() >= kMaxApps) {
            continue;
        }
        // Not every process of the scope is in the sandbox: bwrap, which builds it, is not.
        const auto info = parse_flatpak_info(
            root.read_owned_in(pid, ".flatpak-info", *owner, kMaxFlatpakInfo).value_or(""));
        if (!info) {
            continue;
        }
        scopes.insert(scope);
        if (!apps.emplace(info->app).second) {
            continue; // a second window of the same app
        }
        const std::string& app = info->app;
        facts.text(app, "runtime", info->runtime);
        facts.number(app, "user", *owner);
        add_permissions(app, *info, facts);
    }
}

} // namespace procpolis::sources
