#include <procpolis/model/world.hpp>

#include <catch2/catch_test_macros.hpp>

#include <cstdint>
#include <string>

namespace model = procpolis::model;
namespace proto = procpolis::proto;

namespace {

model::Entry entry(std::string name, std::uint64_t ino,
                   proto::EntityKind kind = proto::EntityKind::File) {
    return {.name = std::move(name), .key = {.dev = 1, .ino = ino}, .meta = {.kind = kind}};
}

} // namespace

TEST_CASE("World gives entities IDs and links them to their directory") {
    model::World world;
    world.add_root(entry("/root", 1, proto::EntityKind::Dir));
    world.apply({.dir = {.dev = 1, .ino = 1},
                 .entries = {entry("sub", 2, proto::EntityKind::Dir), entry("a", 3)}});
    world.apply({.dir = {.dev = 1, .ino = 2}, .entries = {entry("b", 4)}});

    const auto entities = world.entities();
    REQUIRE(entities.size() == 4);
    CHECK(entities[0].id == 1);
    CHECK(entities[0].parent == 0);
    CHECK(entities[0].name == "/root");
    CHECK(entities[1].parent == 1);
    CHECK(entities[3].name == "b");
    CHECK(entities[3].parent == entities[1].id);
}

TEST_CASE("World counts a file with several hard links once") {
    model::World world;
    world.add_root(entry("/root", 1, proto::EntityKind::Dir));
    world.apply({.dir = {.dev = 1, .ino = 1}, .entries = {entry("first", 2), entry("second", 2)}});
    const auto entities = world.entities();
    REQUIRE(entities.size() == 2);
    CHECK(entities[1].name == "first");
}

TEST_CASE("World tells a reused inode number apart by its birth time") {
    model::World world;
    world.add_root(entry("/root", 1, proto::EntityKind::Dir));
    auto reborn = entry("new", 2);
    reborn.key.birth_ns = 5;
    world.apply({.dir = {.dev = 1, .ino = 1}, .entries = {entry("old", 2), reborn}});
    CHECK(world.size() == 3);
}

TEST_CASE("World marks an unreadable directory and ignores unknown ones") {
    model::World world;
    world.add_root(entry("/root", 1, proto::EntityKind::Dir));
    world.apply({.dir = {.dev = 1, .ino = 1}, .unreadable = true, .entries = {}});
    world.apply({.dir = {.dev = 1, .ino = 77}, .entries = {entry("lost", 78)}});
    const auto entities = world.entities();
    REQUIRE(entities.size() == 1);
    CHECK(entities[0].meta.attrs == proto::FsAttrs::Unreadable);
}
