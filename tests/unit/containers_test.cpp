#include <procpolis/sources/containers.hpp>

#include <catch2/catch_test_macros.hpp>

#include <array>
#include <string>
#include <string_view>

using namespace procpolis::sources;
using namespace std::string_view_literals;

namespace {

constexpr std::array<std::string_view, 2> kPodman{"/home/demo/.local/share/containers/storage",
                                                  "/run/user/1000/containers"};

/// A distrobox as Podman writes it, shortened.
constexpr std::string_view kDistrobox = R"({
  "ociVersion": "1.0.0",
  "process": {
    "args": ["/usr/bin/entrypoint", "--name", "demo"],
    "capabilities": {"effective": ["CAP_CHOWN", "CAP_SYS_ADMIN", "CAP_NET_ADMIN"]}
  },
  "annotations": {"io.podman.annotations.privileged": "TRUE"},
  "mounts": [
    {"destination": "/proc", "type": "proc", "source": "proc"},
    {"destination": "/dev", "type": "bind", "source": "/dev", "options": ["rbind"]},
    {"destination": "/run/host/", "type": "bind", "source": "/", "options": ["rbind"]},
    {"destination": "/etc/hosts", "type": "bind", "source": "/etc/hosts", "options": ["ro", "rbind"]},
    {"destination": "/usr/bin/entrypoint", "type": "bind", "source": "/usr/bin/distrobox-init",
     "options": ["ro", "rbind"]},
    {"destination": "/run/.containerenv", "type": "bind",
     "source": "/run/user/1000/containers/overlay-containers/1/userdata/.containerenv"},
    {"destination": "/var/log/journal", "type": "bind",
     "source": "/home/demo/.local/share/containers/storage/volumes/2/_data"},
    {"destination": "/home/demo", "type": "bind", "source": "/home/demo", "options": ["rbind"]}
  ],
  "linux": {
    "uidMappings": [{"containerID": 1000, "hostID": 0, "size": 1},
                    {"containerID": 0, "hostID": 1, "size": 1000}],
    "namespaces": [{"type": "uts"}, {"type": "mount"}, {"type": "user"},
                   {"type": "network", "path": "/proc/1/ns/net"}]
  }
})";

} // namespace

TEST_CASE("parse_conmon finds the container and Podman's folders") {
    const auto conmon = parse_conmon(
        "/usr/bin/conmon\0--api-version\0"
        "1\0-c\0abc123\0-u\0abc123\0-r\0/usr/bin/crun\0"
        "-b\0/data/abc123/userdata\0-n\0web\0--exit-command-arg\0--root\0"
        "--exit-command-arg\0/data\0--exit-command-arg\0--runroot\0--exit-command-arg\0/run/c\0"sv);
    CHECK(conmon == Conmon{.id = "abc123",
                           .name = "web",
                           .bundle = "/data/abc123/userdata",
                           .storage = "/data",
                           .driver = "overlay",
                           .runroot = "/run/c",
                           .exec = false});
    const auto exec = parse_conmon("conmon\0-c\0abc\0-b\0/b\0-e\0--exec-attach\0"sv);
    CHECK((exec && exec->exec));
    CHECK_FALSE(parse_conmon("conmon\0-b\0/b\0"sv));             // no ID
    CHECK_FALSE(parse_conmon("conmon\0-c\0../etc\0-b\0/b\0"sv)); // not an ID
    CHECK_FALSE(parse_conmon("conmon\0-c\0abc\0"sv));            // no bundle
    CHECK_FALSE(parse_conmon("conmon\0-c"sv));
    CHECK_FALSE(parse_conmon(""));
}

TEST_CASE("parse_container_config tells what a container can reach") {
    const auto config = parse_container_config(kDistrobox, kPodman);
    CHECK(config ==
          ContainerConfig{
              .kind = ContainerKind::Distrobox,
              .privileged = true,
              .own_namespaces = {"mount", "user", "uts"},
              .joined_namespaces = {"network"},
              .network_path = "",
              .root_is = 1,
              .rights = 3,
              .seccomp = false,
              .selinux_label = "",
              .host_folders =
                  {{.source = "/", .destination = "/run/host/", .read_only = false},
                   {.source = "/etc/hosts", .destination = "/etc/hosts", .read_only = true},
                   {.source = "/usr/bin/distrobox-init",
                    .destination = "/usr/bin/entrypoint",
                    .read_only = true},
                   {.source = "/home/demo", .destination = "/home/demo", .read_only = false}},
          });
    const auto toolbox = parse_container_config(
        R"({"process": {"args": ["/usr/bin/toolbox", "--log-level", "debug", "init-container"],
                        "selinuxLabel": "system_u:system_r:container_t:s0"},
            "linux": {"seccomp": {"defaultAction": "SCMP_ACT_ERRNO"},
                      "namespaces": [{"type": "pid"}, {"type": "pid"},
                                     {"type": "network", "path": "/run/user/1000/netns/netns-1"}]}})",
        kPodman);
    // No user namespace: root inside is root.
    CHECK(toolbox == ContainerConfig{.kind = ContainerKind::Toolbox,
                                     .privileged = false,
                                     .own_namespaces = {"network", "pid"},
                                     .joined_namespaces = {},
                                     .network_path = "/run/user/1000/netns/netns-1",
                                     .root_is = std::nullopt,
                                     .rights = 0,
                                     .seccomp = true,
                                     .selinux_label = "system_u:system_r:container_t:s0",
                                     .host_folders = {}});
}

TEST_CASE("parse_container_config survives broken and hostile files") {
    CHECK_FALSE(parse_container_config("", kPodman));
    CHECK_FALSE(parse_container_config("[1, 2]", kPodman));
    CHECK_FALSE(parse_container_config(R"({"process": )", kPodman));
    CHECK_FALSE(parse_container_config(std::string(100, '[') + std::string(100, ']'), kPodman));
    CHECK_FALSE(parse_container_config("{\"a\": \"" + std::string(kMaxContainerFile, 'x') + "\"}",
                                       kPodman));
    // Wrong types everywhere: ignored, not trusted.
    const auto odd = parse_container_config(
        R"({"process": "x", "mounts": [1, {"type": "bind", "source": 7}, {"type": "bind",
            "source": "/a\nb", "destination": "/c"}], "linux": {"uidMappings": [{"containerID": 0,
            "hostID": -5, "size": 1}, {"containerID": 0, "hostID": 99999999999, "size": 1}],
            "namespaces": "all"}, "annotations": {"io.podman.annotations.privileged": true}})",
        kPodman);
    CHECK(odd == ContainerConfig{});
    std::string many = R"({"mounts": [)";
    for (int i = 0; i < 100; ++i) {
        many += R"({"type": "bind", "source": "/x", "destination": "/y"},)";
    }
    many += "{}]}";
    CHECK(parse_container_config(many, kPodman).value_or(ContainerConfig{}).host_folders.size() ==
          64);
}

TEST_CASE("parse_network_helper finds the namespace pasta serves, and its ports") {
    CHECK(
        parse_network_helper(
            "pasta.avx2",
            "/usr/bin/pasta\0--config-net\0-t\08080:80\0-u\0none\0--netns\0/run/user/1000/netns/netns-1\0"sv) ==
        NetworkHelper{.tool = "pasta",
                      .paths = {"/usr/bin/pasta", "/run/user/1000/netns/netns-1"},
                      .ports = "tcp 8080:80"});
    CHECK(parse_network_helper("slirp4netns", "slirp4netns\0--netns-type=path\0/run/n\0tap0\0"sv) ==
          NetworkHelper{.tool = "slirp4netns", .paths = {"/run/n"}, .ports = ""});
    CHECK_FALSE(parse_network_helper("bash", "/run/n"sv));
    std::string many{"pasta"};
    for (int i = 0; i < 100; ++i) {
        many += "\0/p\0-t\0"sv;
        many += std::string(300, '1');
    }
    const auto capped = parse_network_helper("pasta", many);
    CHECK((capped && capped->paths.size() == 16 && capped->ports.size() < 1024));
}

TEST_CASE("parse_container_images reads the image of each container") {
    CHECK(
        parse_container_images(
            R"([{"id": "abc", "metadata": "{\"image-name\":\"registry.example/demo:1\",\"name\":\"web\"}"},
                  {"id": "def", "metadata": "not json"},
                  {"id": "../x", "metadata": "{\"image-name\":\"bad\"}"},
                  {"metadata": "{\"image-name\":\"no id\"}"}, 5])") ==
        std::vector<ContainerImage>{{.id = "abc",
                                     .image = "registry.example/demo:1",
                                     .layer = "",
                                     .image_id = "",
                                     .name = ""}});
    CHECK(parse_container_images("{}").empty());
    CHECK(parse_container_images("").empty());
}

TEST_CASE("parse_images reads names and the uppermost layer") {
    CHECK(parse_images(R"([
        {"id": "a1", "names": ["localhost/demo:1", "localhost/demo:latest", 7], "layer": "top"},
        {"id": "b2", "names": null, "layer": "../top"},
        {"id": "../c3"}, {"names": ["no id"]}, 5])") ==
          std::vector<Image>{
              {.id = "a1", .names = {"localhost/demo:1", "localhost/demo:latest"}, .layer = "top"},
              {.id = "b2", .names = {}, .layer = ""}});
    CHECK(parse_images("").empty());
    CHECK(parse_images("{}").empty());
    CHECK(parse_images(std::string(5 << 20, ' ')).empty()); // too large to be one
}

TEST_CASE("Layers are followed down from a container's own") {
    const auto layers = parse_layers(R"([
        {"id": "base", "diff-size": 1000},
        {"id": "mid", "parent": "base", "diff-size": 200},
        {"id": "mapped", "parent": "mid"},
        {"id": "own", "parent": "mapped"},
        {"id": "loop1", "parent": "loop2"}, {"id": "loop2", "parent": "loop1"},
        {"id": "lost", "parent": "nowhere"},
        {"id": "../bad", "parent": "base"}, {"parent": "base"}, 7,
        {"id": "neg", "diff-size": -5}])");
    CHECK(layers.size() == 8);
    CHECK(layers_below(layers, "own") == LayerChain{.count = 3, .size = 1200});
    CHECK(layers_below(layers, "base") == LayerChain{});
    CHECK(layers_below(layers, "unknown") == LayerChain{});
    CHECK(layers_below(layers, "lost") == LayerChain{});
    CHECK(layers_below(layers, "loop1").count == 1); // each once
    CHECK(layer_chain(layers, "own") == std::vector<std::string>{"own", "mapped", "mid", "base"});
    CHECK(layer_chain(layers, "unknown").empty());
    CHECK(parse_layers("").empty());
    CHECK(parse_layers("{}").empty());
}

TEST_CASE("A Quadlet is found by its service and the file it was generated from") {
    CHECK(service_of("0::/system.slice/web.service/supervisor\n") == "web.service");
    CHECK(service_of("0::/user.slice/user-1000.slice/user@1000.service/app.slice/web.service/"
                     "libpod-payload-ab12\n") == "web.service");
    CHECK(service_of("0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-x.scope\n") ==
          "user@1000.service"); // the user's manager: no Quadlet file has this name
    CHECK(service_of("0::/init.scope\n").empty());
    CHECK(service_of("").empty());
    CHECK(quadlet_source("[Unit]\nSourcePath=/etc/containers/systemd/web.container\n") ==
          "/etc/containers/systemd/web.container");
    CHECK(quadlet_source("[Unit]\nSourcePath=/etc/fstab\n").empty()); // made by another generator
    CHECK(quadlet_source("SourcePath=web.container\n").empty());
    CHECK(quadlet_source("[Service]\nExecStart=/usr/bin/podman run x\n").empty());
    CHECK(quadlet_source("").empty());
}
