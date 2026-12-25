#include <procpolis/redact/leak_check.hpp>
#include <procpolis/redact/redactor.hpp>

#include "must.hpp"
#include "rights.hpp"

#include <catch2/catch_test_macros.hpp>
#include <catch2/generators/catch_generators.hpp>

#include <algorithm>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace proto = procpolis::proto;
using namespace procpolis::redact;
using procpolis::test::must;

namespace {

proto::FsEntity entity(std::uint32_t id, std::uint32_t parent, std::string_view name,
                       proto::EntityKind kind = proto::EntityKind::Dir, std::uint32_t mode = 0755) {
    return {.id = id, .parent = parent, .meta = {.kind = kind, .mode = mode}, .name = name};
}

/// A distribution with one program and some units, and one home.
proto::Delta small_system() {
    using enum proto::EntityKind;
    proto::Delta delta;
    delta.changed = {
        entity(1, 0, "/usr"),
        entity(2, 1, "bin"),
        entity(3, 2, "bash", File),
        entity(4, 2, "gnome-terminal-server", File),
        entity(5, 1, "lib"),
        entity(6, 5, "getty@.service", File, 0644),
        entity(7, 5, "org.example.Power.service", File, 0644),
        entity(8, 1, "local"),
        entity(9, 8, "bin"),
        entity(10, 9, "private-tool", File),
        entity(20, 0, "/home/karla"),
        entity(21, 20, "Documents"),
        entity(22, 21, "divorce.pdf", File, 0644),
        entity(23, 20, "link", Unknown, 0120777),
    };
    delta.changed.back().meta.target = "../../usr/bin/../local/bin/private-tool";
    return delta;
}

Redactor taught() {
    Redactor redactor;
    redactor.learn(small_system());
    return redactor;
}

std::string bytes(std::initializer_list<int> values) {
    std::string text;
    for (const int value : values) {
        text += static_cast<char>(value);
    }
    return text;
}

/// Everything that is in a frame after it was written and read again.
proto::Delta through_file(const proto::Delta& delta, proto::Bytes& storage) {
    storage = proto::encode_again({.tick = 7,
                                   .mono_ns = 8,
                                   .wall_ns = 9,
                                   .flags = proto::FrameFlags::Keyframe,
                                   .delta = delta});
    const auto frame =
        must(proto::read_frame(*must(proto::decode(storage, 1 << 20))->body_as_Frame()));
    CHECK(frame.tick == 7);
    CHECK(frame.mono_ns == 8);
    CHECK(frame.wall_ns == 9);
    CHECK(frame.flags == proto::FrameFlags::Keyframe);
    return frame.delta;
}

} // namespace

TEST_CASE("the names of the distribution stay, and others go") {
    Redactor redactor = taught();
    auto delta = small_system();
    redactor.apply(delta);
    std::vector<std::string> names;
    names.reserve(delta.changed.size());
    for (const auto& one : delta.changed) {
        names.emplace_back(one.name);
    }
    CHECK(names == std::vector<std::string>{"/usr", "bin", "bash", "gnome-terminal-server", "lib",
                                            "getty@.service", "org.example.Power.service", "local",
                                            "bin", "name-1", "/home/name-2", "Documents",
                                            "name-3.pdf", "name-4"});
    // The target of a link names the same things as the files do.
    CHECK(delta.changed.back().meta.target == "../../usr/bin/../local/bin/name-1");
    CHECK(redactor.people().empty()); // the top of a tree is a path, and nobody is in "/home"
}

TEST_CASE("a path is redacted name by name") {
    Redactor redactor = taught();
    CHECK(redactor.path("/usr/share/anything/at all") == "/usr/share/anything/at all");
    CHECK(redactor.path("/home/karla/Documents/x.PDF") == "/home/name-1/Documents/name-2.pdf");
    CHECK(redactor.path("/home/karla") == "/home/name-1");
    CHECK(redactor.path("/home/Documents") == "/home/name-3");
    CHECK(redactor.path("/usr/../home/karla") == "/usr/../home/name-1");
    CHECK(redactor.path("/usr/local/bin/bash") == "/usr/local/bin/name-4");
    CHECK(redactor.path("/../../usr/bin") == "/../../usr/bin");
    CHECK(redactor.path("//home//karla/") == "//home//name-1/");
    CHECK(redactor.path("/etc/NetworkManager/system-connections") == "/etc/NetworkManager/name-5");
    CHECK(redactor.path("").empty());
    // An extension of its own could say something.
    CHECK(redactor.path("/home/a.karla") == "/home/name-6");
}

TEST_CASE("programs keep their name wherever it is written") {
    Redactor redactor = taught();
    CHECK(redactor.word("bash") == "bash");
    CHECK(redactor.word("gnome-terminal-") == "gnome-terminal-"); // as the kernel cuts it off
    CHECK(redactor.word("org.example.Power") == "org.example.Power");
    CHECK(redactor.word("private-tool") == "name-1");
    CHECK(redactor.word("private-tool") == "name-1");
    CHECK(Redactor{{"private-tool"}}.word("private-tool") == "private-tool");
}

TEST_CASE("units keep what they are") {
    Redactor redactor = taught();
    CHECK(redactor.unit("getty@.service") == "getty@.service");
    CHECK(redactor.unit("getty@3.service") == "getty@3.service");
    CHECK(redactor.unit("getty@karla.service") == "getty@name-1.service");
    CHECK(redactor.unit("backup-karla.timer") == "name-2.timer");
    CHECK(redactor.unit("app-org.example.Secret-12.scope") == "name-3.scope");
    CHECK(redactor.unit("user-1000.slice") == "user-1000.slice");
    CHECK(redactor.unit("user-karla.slice") == "name-4.slice");
    CHECK(redactor.control_group("/user.slice/user-1000.slice/session-2.scope") ==
          "/name-5.slice/user-1000.slice/session-2.scope");
}

TEST_CASE("addresses lose their end") {
    CHECK(Redactor::address(bytes({203, 0, 113, 7})) == bytes({203, 0, 0, 0}));
    CHECK(Redactor::address(bytes({127, 0, 0, 1})) == bytes({127, 0, 0, 1}));
    CHECK(Redactor::address(bytes({0, 0, 0, 0})) == bytes({0, 0, 0, 0}));
    CHECK(Redactor::address(bytes({0x20, 1, 0xd, 0xb8, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12})) ==
          bytes({0x20, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0}));
    const auto here = bytes({0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1});
    CHECK(Redactor::address(here) == here);
    CHECK(Redactor::address(bytes({0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 203, 0, 113, 7})) ==
          bytes({0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 203, 0, 0, 0}));
    CHECK(Redactor::address("odd") == std::string(3, '\0'));
}

TEST_CASE("only texts without an address or a serial number are plain") {
    const auto good = GENERATE(as<std::string>{}, "", "Mitigation: PTI", "0000:00:1f.2", "7.1.3",
                               "0-3,8", "nvme0n1", "facade", "10/07/2026");
    CHECK(is_plain(good));
    const auto bad = GENERATE(as<std::string>{}, "00:1b:2c:3d:4e:5f", "00-1b-2c-3d-4e-5f",
                              "192.0.2.17", "fe80::1", "2001:db8:1:2:3:4:5:6", "karla@example.org",
                              "S6PTNM0T123456789012", "0123456789ab",
                              "f81d4fae-7dec-11d0-a765-00a0c91e6bf6", "two\nlines", "gr\xc3\xbc");
    CHECK_FALSE(is_plain(bad));
}

TEST_CASE("a label keeps its type, but no name of its own") {
    CHECK(Redactor::label("system_u:object_r:bin_t:s0") == "system_u:object_r:bin_t:s0");
    CHECK(Redactor::label("system_u:system_r:container_t:s0:c12,c900") ==
          "system_u:system_r:container_t:s0:c12,c900");
    CHECK(Redactor::label("karla_u:object_r:bin_t:s0") == "user_u:object_r:bin_t:s0");
    CHECK(Redactor::label("system_u:object_r:karla.process:s0") == "unknown");
    CHECK(Redactor::label("system_u:object_r:bin_t:karla") == "system_u:object_r:bin_t");
    CHECK(Redactor::label("karla") == "unknown");
    CHECK(Redactor::label("").empty());
}

TEST_CASE("network interfaces are known by their form") {
    Redactor redactor;
    for (const std::string name : {"lo", "eth0", "enp3s0", "wlp0s20f3", "wg0"}) {
        CHECK(redactor.network_interface(name) == name);
    }
    CHECK(redactor.network_interface("enx001b2c3d4e5f") == "name-1");
    CHECK(redactor.network_interface("wg-karla") == "name-2");
}

TEST_CASE("a partition stays on its disk, without the names of its folders") {
    proto::Delta delta;
    const auto entry = [](std::string item, std::string key, std::string text) {
        return proto::FactEntry{
            .item = std::move(item), .key = std::move(key), .text = std::move(text)};
    };
    delta.facts = {
        {.name = "block devices",
         .entries = {entry("sda", "behind", "0000:00:1f.2"), entry("sda1", "on", "sda"),
                     entry("md0", "on", "sda1, sdb1"), entry("sda1", "subvolumes", "/home, /karla"),
                     entry("dm-0", "device file", "/dev/mapper/karla")}}};
    Redactor redactor;
    redactor.learn(delta);
    redactor.apply(delta);
    std::vector<std::string> left;
    for (const auto& fact : delta.facts.front().entries) {
        left.push_back(fact.item + " " + fact.key + " " + fact.text);
    }
    CHECK(left ==
          std::vector<std::string>{"sda behind 0000:00:1f.2", "sda1 on sda", "md0 on sda1, sdb1"});
}

TEST_CASE("nothing private is left in any field") {
    // The word is in every text that a frame can have.
    const std::string secret = "karla";
    const std::string file = "/home/karla/karla.txt";
    auto delta = small_system();
    delta.changed.push_back(entity(30, 21, "karla.txt", proto::EntityKind::File, 0644));
    auto& meta = delta.changed.back().meta;
    meta.target = file;
    meta.label = proto::Label::of("karla_u:object_r:karla:s0");
    meta.xattrs = std::string{"user.karla\0security.karla@x\0", 28};
    meta.program = {.kind = proto::ContentKind::Script, .interpreter = file + " karla"};
    delta.mounts = {{.id = 1,
                     .parent = 0,
                     .point = file,
                     .root = file,
                     .fs_type = "fuse.karla@x",
                     .source = "karla:/share",
                     .options = "rw,karla=1"}};
    const auto fact = [&](std::string group, std::string key, std::string text) {
        delta.facts.push_back(
            {.name = std::move(group),
             .entries = {{.item = secret, .key = std::move(key), .text = std::move(text)}}});
    };
    fact("users", "home", file);
    fact("groups", "members", "root,karla");
    fact("units", "needs", "karla.service, getty@karla.service");
    fact("units", "description", "Karla's backup");
    fact("journal", "last message", "karla logged in");
    fact("Wi-Fi", "network", secret);
    fact("neighbors", "hardware address", secret);
    fact("containers", "host folders", file);
    fact("karla", "karla", secret);
    fact("usb devices", "model", "Karla's phone");
    delta.facts.back().entries.front().item = "1-2";
    auto rights = procpolis::test::some_rights();
    rights.label = "karla_u:karla:karla:karla";
    delta.processes = {{.id = 1,
                        .parent = 0,
                        .program = 3,
                        .pid = 10,
                        .started = 1,
                        .info = {.name = secret,
                                 .command = std::string{"/usr/bin/bash\0--password=karla\0", 32},
                                 .exe = file,
                                 .cwd = file,
                                 .root = file,
                                 .rights = rights,
                                 .cgroup = "/karla.slice/app-karla.scope",
                                 .processors = "karla@0"}}};
    delta.activities = {{.id = 1,
                         .memory = {{.inode = 1, .size = 2, .name = secret}},
                         .thread_names = std::string{"bash\0karla\0", 11}}};
    delta.sockets = {{.id = 1, .kind = proto::SocketKind::Unix, .path = file},
                     {.id = 2, .kind = proto::SocketKind::Unix, .path = "@karla"},
                     {.id = 3, .kind = proto::SocketKind::Unix, .path = "@" + file},
                     {.id = 4, .kind = proto::SocketKind::Netlink, .path = "karla@x"}};
    delta.happened = {
        .starts = {{.program = 0, .path = file, .parent = 1}},
        .ends = {{.program = 0, .path = file, .process = 1, .status = 0, .lasted = 1}},
        .denials = {{.command = secret,
                     .permissions = "read karla@",
                     .target_class = "karla@",
                     .source = "karla_u:karla_r:karla:s0",
                     .target = "karla",
                     .name = file},
                    {.name = secret}},
        .signals = {{.command = secret, .sender_command = secret}}};

    LeakCheck before{{secret}};
    before.look(delta);
    CHECK(before.found().size() >= 24);

    Redactor redactor;
    redactor.learn(delta);
    redactor.apply(delta);
    proto::Bytes storage;
    LeakCheck after{{secret}};
    after.look(through_file(delta, storage));
    for (const auto& [where, times] : after.found()) {
        FAIL_CHECK(where << ": " << times);
    }
    CHECK(delta.processes.front().info.command == std::string{"bash\0", 5});
    CHECK(redactor.unknown_groups() == std::set<std::string>{"Wi-Fi", "karla", "neighbors"});
}

TEST_CASE("a file keeps its placeholder, and a folder that moved keeps its content") {
    Redactor redactor = taught();
    auto delta = small_system();
    redactor.apply(delta);
    // "/usr/bin" is moved into the home, and a keyframe says everything again.
    proto::Delta moved;
    moved.changed = {entity(2, 20, "bin"), entity(3, 2, "bash", proto::EntityKind::File),
                     entity(22, 21, "divorce.pdf", proto::EntityKind::File, 0644),
                     entity(40, 2, "new", proto::EntityKind::File)};
    redactor.apply(moved);
    CHECK(moved.changed[0].name == "name-5");
    CHECK(moved.changed[1].name == "bash");
    CHECK(moved.changed[2].name == "name-3.pdf");
    CHECK(moved.changed[3].name == "name-6");
}

TEST_CASE("folders inside themselves and unknown parents are harmless") {
    Redactor redactor;
    proto::Delta delta;
    delta.changed = {entity(1, 2, "a"), entity(2, 1, "b"), entity(3, 99, "usr"),
                     entity(4, 4, "usr", proto::EntityKind::Unknown)};
    delta.changed.back().meta.target = "../../usr";
    redactor.learn(delta);
    redactor.apply(delta);
    CHECK(std::ranges::all_of(delta.changed,
                              [](const auto& one) { return one.name.starts_with("name-"); }));
}

TEST_CASE("the leak check finds words in any case") {
    CHECK(contains_word("/home/Karla/x", "karla"));
    CHECK(contains_word("mykarlabackup", "karla"));
    CHECK_FALSE(contains_word("karl", "karla"));
    CHECK_FALSE(contains_word("anything", ""));
    // Short words stand alone, or they would be everywhere.
    CHECK(contains_word("/home/al/x", "al"));
    CHECK_FALSE(contains_word("/usr/local/portal", "al"));
    CHECK(contains_word("local al", "al"));
}

TEST_CASE("people are found for the leak check") {
    Redactor redactor;
    proto::Delta delta;
    delta.changed = {entity(1, 0, "/home"), entity(2, 1, "karla"), entity(3, 1, "lost+found")};
    delta.facts = {{.name = "users",
                    .entries = {{.item = "root", .key = "id", .number = 0, .text = ""},
                                {.item = "otto", .key = "id", .number = 1001, .text = ""},
                                {.item = "nobody", .key = "id", .number = 65534, .text = ""}}}};
    redactor.learn(delta);
    CHECK(redactor.people() == std::set<std::string>{"karla", "otto"});
}
