#include <procpolis/sources/lives.hpp>

#include <life_record.h>

#include <catch2/catch_test_macros.hpp>

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <span>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

namespace {

using namespace procpolis::sources;

constexpr life_record kExec{.time = 5, .started = 3, .pid = 42, .kind = LIFE_EXEC, .fork = {}};

std::vector<std::byte> bytes_of(const life_record& record, std::string_view after = {}) {
    std::vector<std::byte> bytes(sizeof record + after.size());
    std::memcpy(bytes.data(), &record, sizeof record);
    if (!after.empty()) {
        std::memcpy(std::span{bytes}.subspan(sizeof record).data(), after.data(), after.size());
    }
    return bytes;
}

/// The start of a program, as the kernel reports it: the path in its place, then `path_size`.
std::vector<std::byte> exec(std::string path, std::uint32_t path_size) {
    auto record = kExec;
    record.exec = {.inode = 7, .path_size = path_size};
    path.resize(LIFE_PATH_SIZE, '?'); // what is there from before
    return bytes_of(record, path);
}

std::string path_of(const std::vector<std::byte>& record) {
    const auto life = parse_life(record);
    REQUIRE(life);
    return std::get<Exec>(life->event).path;
}

} // namespace

TEST_CASE("What the kernel reports about a process is understood") {
    auto record = kExec;
    record.kind = LIFE_FORK;
    record.fork = {.parent = 41};
    CHECK(parse_life(bytes_of(record)) ==
          Life{.time = 5, .pid = 42, .started = 3, .event = Fork{.parent = 41}});

    record.kind = LIFE_EXIT;
    record.exit = {.lasted = 1'000, .status = 3 << 8};
    CHECK(parse_life(bytes_of(record)) ==
          Life{.time = 5,
               .pid = 42,
               .started = 3,
               .event = Exit{.status = 3 << 8, .lasted = std::chrono::microseconds{1}}});

    using namespace std::string_literals;
    CHECK(parse_life(exec("/usr/bin/true\0"s, 14)) ==
          Life{.time = 5,
               .pid = 42,
               .started = 3,
               .event = Exec{.inode = 7, .path = "/usr/bin/true"}});
}

TEST_CASE("A path is bytes, and half a path is none") {
    using namespace std::string_literals;
    CHECK(path_of(exec("/tmp/\xff\n\0"s, 8)) == "/tmp/\xff\n");
    CHECK(path_of(exec("", 0)).empty()); // the kernel couldn't read it
    // It ends where its NUL is, or else where the kernel says.
    CHECK(path_of(exec("/a\0/b\0"s, 6)) == "/a");
    CHECK(path_of(exec("/ab", 2)) == "/a");
    CHECK(path_of(exec(std::string(LIFE_PATH_SIZE - 1, 'x') + '\0', LIFE_PATH_SIZE)).empty());
    CHECK(path_of(exec("/a", 0xffff'ffff)).empty());
}

TEST_CASE("What isn't a record is left out") {
    CHECK(!parse_life({}));
    auto record = kExec;
    const auto whole = bytes_of(record);
    CHECK(!parse_life(std::span{whole}.first(whole.size() - 1)));
    record.kind = 0;
    CHECK(!parse_life(bytes_of(record)));
    record.kind = 99;
    CHECK(!parse_life(bytes_of(record)));
    // A program without the space for its path: nothing is read behind the end.
    record.kind = LIFE_EXEC;
    record.exec = {.inode = 7, .path_size = 14};
    CHECK(path_of(bytes_of(record)).empty());
}
