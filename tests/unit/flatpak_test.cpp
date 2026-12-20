#include <procpolis/sources/flatpak.hpp>

#include <catch2/catch_test_macros.hpp>

#include <string>

using namespace procpolis::sources;

TEST_CASE("parse_flatpak_info reads which app it is and what it may do") {
    const auto info = parse_flatpak_info(R"([Application]
name=org.example.Notes
runtime=runtime/org.freedesktop.Platform/x86_64/26.08

[Instance]
instance-id=123
session-bus-proxy=true

[Context]
shared=ipc;network;
sockets=fallback-x11;wayland;ssh-auth;
devices=dri;
filesystems=home;xdg-run/gnupg:ro;/media;

[Session Bus Policy]
org.freedesktop.Flatpak=talk
org.example.Notes.Tray=own
org.freedesktop.Notifications=see

[System Bus Policy]
org.freedesktop.UPower=talk

[Environment]
SECRET=never read
)");
    CHECK(info == FlatpakInfo{.app = "org.example.Notes",
                              .runtime = "org.freedesktop.Platform 26.08",
                              .shared = {"ipc", "network"},
                              .sockets = {"fallback-x11", "wayland", "ssh-auth"},
                              .devices = {"dri"},
                              .filesystems = {"home", "xdg-run/gnupg:ro", "/media"},
                              .session_bus = {"org.freedesktop.Flatpak", "org.example.Notes.Tray"},
                              .system_bus = {"org.freedesktop.UPower"}});
}

TEST_CASE("parse_flatpak_info survives broken and hostile files") {
    CHECK_FALSE(parse_flatpak_info(""));
    CHECK_FALSE(parse_flatpak_info("[Context]\nshared=network\n"));     // which app?
    CHECK_FALSE(parse_flatpak_info("[Application]\nname=../../etc\n")); // not a name
    CHECK_FALSE(parse_flatpak_info("[Application]\nname=" + std::string(300, 'a')));
    CHECK_FALSE(parse_flatpak_info("[Application]\nname=a\n" + std::string(70000, '#')));
    // A name outside its section counts for nothing.
    CHECK_FALSE(parse_flatpak_info("[Instance]\nname=org.example.App\n"));
    std::string many = "[Application]\nname=a\nruntime=odd\n[Context]\nfilesystems=";
    for (int i = 0; i < 100; ++i) {
        many += "x;";
    }
    const auto info = parse_flatpak_info(many + "\n[");
    CHECK(info == FlatpakInfo{.app = "a",
                              .runtime = "",
                              .shared = {},
                              .sockets = {},
                              .devices = {},
                              .filesystems = std::vector<std::string>(64, "x"),
                              .session_bus = {},
                              .system_bus = {}});
}
