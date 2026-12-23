#include <procpolis/sources/flatpak.hpp>

#include <catch2/catch_test_macros.hpp>

#include <string>

using namespace procpolis::sources;
using namespace std::string_literals;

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

TEST_CASE("extended_ref finds what an add-on belongs to") {
    CHECK(extended_ref("[Runtime]\nname=org.example.App.Locale\n\n[ExtensionOf]\n"
                       "ref=app/org.example.App/x86_64/stable\nruntime=x\n") ==
          "app/org.example.App/x86_64/stable");
    CHECK(extended_ref("[Application]\nname=org.example.App\nref=app/other\n").empty());
    CHECK(extended_ref("").empty());
    // Written by another tool, with spaces.
    CHECK(extended_ref("[ExtensionOf]\nref = runtime/org.example.Platform/x86_64/1\n") ==
          "runtime/org.example.Platform/x86_64/1");
    CHECK(extended_ref("[ExtensionOf]\nreference=x\n[Other]\nref=y\n").empty());
    CHECK(extended_ref("[ExtensionOf]\nref=" + std::string(5000, 'a')).size() == 1024);
}

TEST_CASE("is_runtime tells runtimes and SDKs from add-ons") {
    CHECK(is_runtime("[Runtime]\nname = org.example.Platform\n"
                     "runtime = org.example.Platform/x86_64/1\nsdk = org.example.Sdk/x86_64/1\n"));
    CHECK(is_runtime("[Runtime]\nname=org.example.Sdk\n"
                     "runtime=org.example.Platform/x86_64/1\nsdk=org.example.Sdk/x86_64/1\n"));
    // An add-on that doesn't say what it belongs to.
    CHECK_FALSE(is_runtime("[Runtime]\nname=org.example.Platform.codec\n"
                           "runtime=org.example.Platform/x86_64/1\n"));
    CHECK_FALSE(is_runtime("[Runtime]\nname=org.example\nruntime=org.example.Platform/x86_64/1\n"));
    CHECK_FALSE(is_runtime("[Runtime]\nname=\nruntime=/x86_64/1\n"));
    CHECK_FALSE(is_runtime(""));
}

TEST_CASE("parse_deployment finds the texts in a GVariant") {
    // As Flatpak writes it: texts end with a NUL, and values begin at multiples of eight.
    const auto bytes = "flathub\0commit\0\0"
                       "appdata-name\0\0\0\0Notes\0\0s"
                       "appdata-version\0"
                       "3.27.2\0\0s"s;
    CHECK(parse_deployment(bytes) ==
          Deployment{.origin = "flathub", .name = "Notes", .version = "3.27.2"});
    CHECK(parse_deployment("") == Deployment{});
    CHECK(parse_deployment("../bad\0"s) == Deployment{});
    // Cut off anywhere, or of another type than text.
    for (std::size_t size = 0; size < bytes.size(); ++size) {
        CHECK(parse_deployment(bytes.substr(0, size)).version.empty());
    }
    CHECK(parse_deployment("x\0appdata-name\0\0\0\0\0\0abc\0\0u"s).name.empty());
}
