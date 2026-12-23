#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

// Podman containers, without asking Podman (track R2, ADR 0029). Each running container has a
// conmon process that watches it, and its command line says where the container's files are.
// Those files are written by whoever started the container, so everything here is hostile input.

namespace procpolis::sources {

/// The largest config.json or containers.json that is read. Real ones have 40 KiB and about 1 KiB
/// per container.
inline constexpr std::size_t kMaxContainerFile = std::size_t{1} << 20U;

/// What conmon's command line says about the container it watches.
struct Conmon {
    /// The full ID, as in the control group "libpod-<id>.scope".
    std::string id;
    std::string name;
    /// The folder with config.json.
    std::string bundle;
    /// Podman's storage: <storage>/<driver>-containers/containers.json.
    std::string storage;
    std::string driver;
    /// Podman's files while it runs (.containerenv, secrets).
    std::string runroot;
    /// `podman exec` starts a conmon of its own for a command in a running container.
    bool exec{};

    bool operator==(const Conmon&) const = default;
};

/// From /proc/PID/cmdline (arguments separated by NULs). Nothing without an ID or a bundle.
[[nodiscard]] std::optional<Conmon> parse_conmon(std::string_view cmdline);

/// A folder of the host that the container sees.
struct HostFolder {
    std::string source;
    std::string destination;
    bool read_only{};

    bool operator==(const HostFolder&) const = default;
};

enum class ContainerKind : std::uint8_t { Container, Toolbox, Distrobox };

/// What the OCI runtime was told to build (the bundle's config.json).
struct ContainerConfig {
    ContainerKind kind{ContainerKind::Container};
    /// podman run --privileged: all rights, all devices, no filters.
    bool privileged{};
    /// Namespaces it has for itself ("network", "pid", ...): made by the runtime, or by Podman and
    /// named by a path. What is in neither list it shares with the host.
    std::vector<std::string> own_namespaces;
    /// Namespaces of another process that it joins (a path in /proc), as the containers of a pod
    /// do.
    std::vector<std::string> joined_namespaces;
    /// Where Podman made its network namespace; empty if the runtime makes it, or there is none.
    std::string network_path;
    /// Which host user "root" inside is. None: no user namespace, so root is root.
    std::optional<std::uint32_t> root_is;
    std::size_t rights{};
    bool seccomp{};
    std::string selinux_label;
    /// Bind mounts from the host, without /dev, /proc, /sys and Podman's own files. At most 64.
    std::vector<HostFolder> host_folders;

    bool operator==(const ContainerConfig&) const = default;
};

/// Nothing if it isn't a JSON object, or nests deeper than any real one does. Bind mounts from the
/// `podman` folders (storage and runroot) are Podman's own, not the host's.
[[nodiscard]] std::optional<ContainerConfig>
parse_container_config(std::string_view json, std::span<const std::string_view> podman);

/// A program that connects a container's network namespace to the host's: pasta or slirp4netns.
struct NetworkHelper {
    std::string tool;
    /// Arguments that are paths: one of them names the namespace it serves. At most 16.
    std::vector<std::string> paths;
    /// Ports it forwards from the host, "tcp 8080:80, udp 53".
    std::string ports;

    bool operator==(const NetworkHelper&) const = default;
};

/// Nothing if `comm` is neither pasta (also pasta.avx2) nor slirp4netns.
[[nodiscard]] std::optional<NetworkHelper> parse_network_helper(std::string_view comm,
                                                                std::string_view cmdline);

/// The systemd service a process runs in, from /proc/PID/cgroup ("web.service"); empty if none.
[[nodiscard]] std::string service_of(std::string_view cgroup);

/// The file a Quadlet unit was generated from (SourcePath= of a unit in the generator folder):
/// "/etc/containers/systemd/web.container". Empty if the unit wasn't made by Quadlet.
[[nodiscard]] std::string quadlet_source(std::string_view unit);

/// The image each container was made from, by ID, from containers.json.
struct ContainerImage {
    std::string id;
    std::string image;
    /// Its own layer, where what it changes is written.
    std::string layer;
    /// The ID of the image: its name can have moved on to a newer one.
    std::string image_id;
    std::string name;

    bool operator==(const ContainerImage&) const = default;
};
[[nodiscard]] std::vector<ContainerImage> parse_container_images(std::string_view json);

/// images.json lists every image, 1.5 KiB each.
inline constexpr std::size_t kMaxImageFile = std::size_t{4} << 20U;

/// One image of the storage, from images.json.
struct Image {
    std::string id;
    /// "docker.io/library/fedora:44". None for one whose name moved on to a newer image. At
    /// most 16.
    std::vector<std::string> names;
    /// Its uppermost layer. Empty for an image without any.
    std::string layer;

    bool operator==(const Image&) const = default;
};
[[nodiscard]] std::vector<Image> parse_images(std::string_view json);

/// layers.json lists every layer of every image and container: 500 bytes each.
inline constexpr std::size_t kMaxLayerFile = std::size_t{8} << 20U;

/// One layer of the storage, from layers.json.
struct Layer {
    std::string id;
    std::string parent;
    std::uint64_t size{};

    bool operator==(const Layer&) const = default;
};
[[nodiscard]] std::vector<Layer> parse_layers(std::string_view json);

/// The layers below `top` (without it), and their size. A loop or a missing parent ends the count.
struct LayerChain {
    std::size_t count{};
    std::uint64_t size{};

    bool operator==(const LayerChain&) const = default;
};
[[nodiscard]] LayerChain layers_below(std::span<const Layer> layers, std::string_view top);

/// The IDs of `top` and the layers below it, each once.
[[nodiscard]] std::vector<std::string> layer_chain(std::span<const Layer> layers,
                                                   std::string_view top);

} // namespace procpolis::sources
