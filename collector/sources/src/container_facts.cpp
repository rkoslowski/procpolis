#include "container_facts.hpp"

#include <procpolis/sources/containers.hpp>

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

constexpr std::size_t kMaxContainers = 256;

/// The real user of a process, from its status file.
std::optional<std::uint32_t> owner_of(const SystemRoot& root, const std::string& pid) {
    const auto status = root.read(std::format("proc/{}/status", pid)).value_or("");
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

void read_containers(const SystemRoot& root, FactList& facts) {
    std::set<std::string, std::less<>> seen;
    std::map<std::string, std::vector<ContainerImage>, std::less<>> images; // by containers.json
    for (const std::string& pid : root.folders("proc")) {
        if (!to_number(pid) || root.read_word(std::format("proc/{}/comm", pid)) != "conmon") {
            continue;
        }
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
            const auto list = std::format("{}/{}-containers/containers.json",
                                          conmon->storage.substr(1), conmon->driver);
            if (!images.contains(list)) {
                images[list] = parse_container_images(
                    root.read_owned(list, *owner, kMaxContainerFile).value_or(""));
            }
            const auto& known = images[list];
            const auto found = std::ranges::find(known, id, &ContainerImage::id);
            if (found != known.end()) {
                facts.text(id, "image", found->image);
            }
        }
        facts.text(id, "kind", kind_name(config->kind));
        facts.text(id, "privileged", config->privileged ? "yes" : "no");
        std::string own;
        for (const std::string& space : config->own_namespaces) {
            own += (own.empty() ? "" : ", ") + space;
        }
        facts.text(id, "own namespaces", own.empty() ? "none" : own);
        if (config->root_is) {
            facts.number(id, "root is host user", *config->root_is);
        }
        facts.number(id, "rights", static_cast<double>(config->rights));
        facts.text(id, "seccomp", config->seccomp ? "yes" : "no");
        facts.text(id, "SELinux", config->selinux_label.empty() ? "none" : config->selinux_label);
        facts.text(id, "host folders", folders_text(config->host_folders));
    }
}

} // namespace procpolis::sources
