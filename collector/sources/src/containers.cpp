#include <procpolis/sources/containers.hpp>

#include "text.hpp"

// Boost.JSON is compiled into this one file instead of linked as libboost_json.so, which the host
// doesn't have: the sensor runs there, built in the box. Alternative: a JSON parser of our own, in
// privileged code, for files anyone can write.
#include <boost/json/src.hpp>

#include <algorithm>
#include <array>
#include <cctype>
#include <format>
#include <map>
#include <ranges>
#include <set>
#include <span>
#include <utility>

namespace procpolis::sources {

namespace {

namespace json = boost::json;

constexpr std::size_t kMaxHostFolders = 64;
constexpr std::size_t kMaxImages = 1024;
constexpr std::size_t kMaxId = 128;
constexpr std::size_t kMaxName = 256;
/// Real files nest five deep; Boost's default would allow 32.
constexpr std::size_t kMaxDepth = 16;

/// Any size: the callers limit it.
std::optional<json::value> parse_json_any(std::string_view text) {
    json::parse_options options;
    options.max_depth = kMaxDepth;
    boost::system::error_code error;
    auto value = json::parse(text, error, {}, options);
    if (error) {
        return std::nullopt;
    }
    return value;
}

std::optional<json::value> parse_json(std::string_view text) {
    return text.size() > kMaxContainerFile ? std::nullopt : parse_json_any(text);
}

const json::value* member(const json::value* value, std::string_view key) {
    const auto* object = value == nullptr ? nullptr : value->if_object();
    return object == nullptr ? nullptr : object->if_contains(key);
}

std::string_view text_of(const json::value* value) {
    const auto* text = value == nullptr ? nullptr : value->if_string();
    return text == nullptr ? std::string_view{} : std::string_view{*text};
}

std::span<const json::value> array_of(const json::value* value) {
    const auto* array = value == nullptr ? nullptr : value->if_array();
    return array == nullptr ? std::span<const json::value>{}
                            : std::span<const json::value>{array->data(), array->size()};
}

std::optional<std::uint64_t> number_of(const json::value* value) {
    if (value == nullptr) {
        return std::nullopt;
    }
    if (const auto* number = value->if_uint64()) {
        return *number;
    }
    if (const auto* number = value->if_int64(); number != nullptr && *number >= 0) {
        return static_cast<std::uint64_t>(*number);
    }
    return std::nullopt;
}

std::string_view last_part(std::string_view path) {
    const auto slash = path.rfind('/');
    return slash == std::string_view::npos ? path : path.substr(slash + 1);
}

/// `path` is `folder` or lies below it.
bool is_below(std::string_view path, std::string_view folder) {
    return path.starts_with(folder) &&
           (path.size() == folder.size() || folder.ends_with('/') || path[folder.size()] == '/');
}

bool has(std::span<const json::value> words, std::string_view word) {
    return std::ranges::any_of(words,
                               [&](const json::value& each) { return text_of(&each) == word; });
}

bool is_id(std::string_view id) {
    return !id.empty() && id.size() <= kMaxId && std::ranges::all_of(id, [](char c) {
        return std::isalnum(static_cast<unsigned char>(c)) != 0;
    });
}

} // namespace

std::optional<Conmon> parse_conmon(std::string_view cmdline) {
    std::vector<std::string_view> args;
    while (!cmdline.empty()) {
        args.push_back(take_until(cmdline, std::string_view{"\0", 1}));
    }
    Conmon conmon;
    std::vector<std::string_view> exit_args; // podman's own command line, for when it ends
    for (std::size_t i = 0; i < args.size(); ++i) {
        const std::string_view arg = args[i];
        const auto value = [&]() -> std::string_view {
            return i + 1 < args.size() ? args[++i] : std::string_view{};
        };
        if (arg == "-c" || arg == "--cid") {
            conmon.id = value();
        } else if (arg == "-n" || arg == "--name") {
            conmon.name = value().substr(0, kMaxName);
        } else if (arg == "-b" || arg == "--bundle") {
            conmon.bundle = value();
        } else if (arg == "-e" || arg == "--exec") {
            conmon.exec = true;
        } else if (arg == "--exit-command-arg") {
            exit_args.push_back(value());
        }
    }
    for (std::size_t i = 0; i + 1 < exit_args.size(); ++i) {
        if (exit_args[i] == "--root") {
            conmon.storage = exit_args[i + 1];
        } else if (exit_args[i] == "--runroot") {
            conmon.runroot = exit_args[i + 1];
        } else if (exit_args[i] == "--storage-driver") {
            conmon.driver = exit_args[i + 1];
        }
    }
    if (conmon.driver.empty()) {
        conmon.driver = "overlay"; // Podman's default
    }
    if (!is_id(conmon.id) || conmon.bundle.empty()) {
        return std::nullopt;
    }
    return conmon;
}

std::optional<ContainerConfig> parse_container_config(std::string_view text,
                                                      std::span<const std::string_view> podman) {
    const auto document = parse_json(text);
    if (!document || !document->is_object()) {
        return std::nullopt;
    }
    const json::value* root = &*document;
    ContainerConfig config;
    const auto* process = member(root, "process");
    const auto* kernel = member(root, "linux");
    config.privileged =
        text_of(member(member(root, "annotations"), "io.podman.annotations.privileged")) == "TRUE";
    const auto args = array_of(member(process, "args"));
    if (!args.empty() && last_part(text_of(args.data())) == "toolbox" &&
        has(args, "init-container")) {
        config.kind = ContainerKind::Toolbox;
    }
    for (const json::value& mount : array_of(member(root, "mounts"))) {
        const auto source = text_of(member(&mount, "source"));
        const auto destination = text_of(member(&mount, "destination"));
        const auto options = array_of(member(&mount, "options"));
        if (last_part(source) == "distrobox-init") {
            config.kind = ContainerKind::Distrobox;
        }
        const bool bind = text_of(member(&mount, "type")) == "bind" || has(options, "bind") ||
                          has(options, "rbind");
        const bool system =
            std::ranges::any_of(std::array{"/dev", "/proc", "/sys"},
                                [&](std::string_view f) { return is_below(source, f); });
        const bool podman_file = std::ranges::any_of(
            podman, [&](std::string_view f) { return !f.empty() && is_below(source, f); });
        const bool readable = !source.empty() && source.find('\n') == std::string_view::npos &&
                              destination.find('\n') == std::string_view::npos;
        if (bind && !system && !podman_file && readable &&
            config.host_folders.size() < kMaxHostFolders) {
            config.host_folders.push_back({.source = std::string{source},
                                           .destination = std::string{destination},
                                           .read_only = has(options, "ro")});
        }
    }
    std::set<std::string, std::less<>> own;
    std::set<std::string, std::less<>> joined;
    for (const json::value& space : array_of(member(kernel, "namespaces"))) {
        const auto type = text_of(member(&space, "type"));
        const auto path = text_of(member(&space, "path"));
        if (type.empty() || own.size() + joined.size() >= 16) {
            continue;
        }
        // A path joins a namespace that exists. In /proc it is another process's; elsewhere
        // (/run/user/1000/netns/...) Podman made it for this container.
        if (path.starts_with("/proc/")) {
            joined.emplace(type);
        } else {
            own.emplace(type);
            if (type == "network" && !path.empty()) {
                config.network_path = std::string{path.substr(0, kMaxName)};
            }
        }
    }
    config.own_namespaces.assign(own.begin(), own.end());
    config.joined_namespaces.assign(joined.begin(), joined.end());
    for (const json::value& mapping : array_of(member(kernel, "uidMappings"))) {
        const auto inside = number_of(member(&mapping, "containerID"));
        const auto outside = number_of(member(&mapping, "hostID"));
        const auto size = number_of(member(&mapping, "size")).value_or(0);
        if (inside == 0 && outside && *outside <= UINT32_MAX && size > 0) {
            config.root_is = static_cast<std::uint32_t>(*outside);
            break;
        }
    }
    config.rights = array_of(member(member(process, "capabilities"), "effective")).size();
    config.seccomp = member(kernel, "seccomp") != nullptr;
    config.selinux_label = text_of(member(process, "selinuxLabel")).substr(0, kMaxName);
    return config;
}

std::optional<NetworkHelper> parse_network_helper(std::string_view comm, std::string_view cmdline) {
    constexpr std::size_t kMaxPaths = 16;
    constexpr std::size_t kMaxPorts = 512;
    NetworkHelper helper;
    if (comm == "pasta" || comm.starts_with("pasta.")) {
        helper.tool = "pasta";
    } else if (comm == "slirp4netns") {
        helper.tool = "slirp4netns";
    } else {
        return std::nullopt;
    }
    std::string_view last;
    while (!cmdline.empty()) {
        const auto arg = take_until(cmdline, std::string_view{"\0", 1});
        if (arg.starts_with('/') && helper.paths.size() < kMaxPaths) {
            helper.paths.emplace_back(arg.substr(0, kMaxName));
        }
        // pasta: -t/--tcp-ports and -u/--udp-ports, "none" or what is forwarded.
        const bool tcp = last == "-t" || last == "--tcp-ports";
        if ((tcp || last == "-u" || last == "--udp-ports") && arg != "none" &&
            helper.ports.size() < kMaxPorts) {
            helper.ports += std::format("{}{} {}", helper.ports.empty() ? "" : ", ",
                                        tcp ? "tcp" : "udp", arg.substr(0, kMaxName));
        }
        last = arg;
    }
    return helper;
}

std::string service_of(std::string_view cgroup) {
    // cgroup v2: one line "0::/path"; the service is the deepest part ending in .service.
    std::string_view path = cgroup;
    take_until(path, ":");
    take_until(path, ":");
    path = trim(path);
    std::string_view service;
    while (!path.empty()) {
        const auto part = take_until(path, "/");
        if (part.ends_with(".service") && part.size() <= kMaxName) {
            service = part;
        }
    }
    return std::string{service};
}

std::string quadlet_source(std::string_view unit) {
    constexpr std::array kSources{".container", ".kube", ".pod"};
    while (!unit.empty()) {
        const auto line = trim(take_until(unit, "\n"));
        if (line.starts_with("SourcePath=")) {
            const auto path = line.substr(std::string_view{"SourcePath="}.size());
            const bool quadlet = path.starts_with('/') && path.size() <= kMaxName &&
                                 std::ranges::any_of(kSources, [&](std::string_view ending) {
                                     return path.ends_with(ending);
                                 });
            return quadlet ? std::string{path} : std::string{};
        }
    }
    return {};
}

std::vector<ContainerImage> parse_container_images(std::string_view text) {
    std::vector<ContainerImage> images;
    const auto document = parse_json(text);
    for (const json::value& entry : array_of(document ? &*document : nullptr)) {
        const auto id = text_of(member(&entry, "id"));
        // The metadata is JSON in a string.
        const auto metadata = parse_json(text_of(member(&entry, "metadata")));
        const auto image = text_of(member(metadata ? &*metadata : nullptr, "image-name"));
        const auto layer = text_of(member(&entry, "layer"));
        const auto image_id = text_of(member(&entry, "image"));
        const auto names = array_of(member(&entry, "names"));
        if (is_id(id) && !image.empty() && images.size() < kMaxImages) {
            images.push_back(
                {.id = std::string{id},
                 .image = std::string{image.substr(0, kMaxName)},
                 .layer = is_id(layer) ? std::string{layer} : std::string{},
                 .image_id = is_id(image_id) ? std::string{image_id} : std::string{},
                 .name = names.empty() ? std::string{}
                                       : std::string{text_of(&names.front()).substr(0, kMaxName)}});
        }
    }
    return images;
}

std::vector<Image> parse_images(std::string_view text) {
    constexpr std::size_t kMaxNames = 16;
    std::vector<Image> images;
    const auto document = text.size() <= kMaxImageFile ? parse_json_any(text) : std::nullopt;
    for (const json::value& entry : array_of(document ? &*document : nullptr)) {
        const auto id = text_of(member(&entry, "id"));
        const auto layer = text_of(member(&entry, "layer"));
        if (!is_id(id) || images.size() >= kMaxImages) {
            continue;
        }
        Image image{.id = std::string{id},
                    .names = {},
                    .layer = is_id(layer) ? std::string{layer} : std::string{}};
        for (const json::value& name : array_of(member(&entry, "names"))) {
            if (const auto word = text_of(&name); !word.empty() && image.names.size() < kMaxNames) {
                image.names.emplace_back(word.substr(0, kMaxName));
            }
        }
        images.push_back(std::move(image));
    }
    return images;
}

std::vector<Layer> parse_layers(std::string_view text) {
    constexpr std::size_t kMaxLayers = 20'000;
    std::vector<Layer> layers;
    const auto document = text.size() <= kMaxLayerFile ? parse_json_any(text) : std::nullopt;
    for (const json::value& entry : array_of(document ? &*document : nullptr)) {
        const auto id = text_of(member(&entry, "id"));
        const auto parent = text_of(member(&entry, "parent"));
        if (is_id(id) && layers.size() < kMaxLayers) {
            layers.push_back({.id = std::string{id},
                              .parent = is_id(parent) ? std::string{parent} : std::string{},
                              .size = number_of(member(&entry, "diff-size")).value_or(0)});
        }
    }
    return layers;
}

namespace {

/// Images have tens; a loop would never end.
constexpr std::size_t kMaxLayersDeep = 512;

/// Calls `use` with `top` and each layer below it. A missing parent ends it.
template <typename Use>
void each_layer(std::span<const Layer> layers, std::string_view top, Use use) {
    std::map<std::string_view, const Layer*, std::less<>> by_id;
    for (const Layer& layer : layers) {
        by_id.emplace(layer.id, &layer);
    }
    std::string_view next = top;
    for (std::size_t deep = 0; !next.empty() && deep <= kMaxLayersDeep; ++deep) {
        const auto found = by_id.find(next);
        if (found == by_id.end()) {
            return;
        }
        use(*found->second);
        next = found->second->parent;
        by_id.erase(found); // so that none comes twice
    }
}

} // namespace

LayerChain layers_below(std::span<const Layer> layers, std::string_view top) {
    LayerChain chain;
    each_layer(layers, top, [&](const Layer& layer) {
        if (layer.id != top) {
            ++chain.count;
            chain.size += layer.size;
        }
    });
    return chain;
}

std::vector<std::string> layer_chain(std::span<const Layer> layers, std::string_view top) {
    std::vector<std::string> ids;
    each_layer(layers, top, [&](const Layer& layer) { ids.push_back(layer.id); });
    return ids;
}

} // namespace procpolis::sources
