#include <procpolis/sources/inotify.hpp>

#include <catch2/catch_test_macros.hpp>

#include <sys/inotify.h>

#include <cstring>
#include <string>
#include <string_view>

using procpolis::sources::parse_inotify_events;

namespace {

std::string record(int wd, std::uint32_t mask, std::string_view padded_name) {
    inotify_event header{};
    header.wd = wd;
    header.mask = mask;
    header.len = static_cast<std::uint32_t>(padded_name.size());
    std::string bytes(sizeof header, '\0');
    std::memcpy(bytes.data(), &header, sizeof header);
    return bytes.append(padded_name);
}

} // namespace

TEST_CASE("parse_inotify_events splits a buffer into events") {
    using namespace std::string_view_literals;
    const auto buffer = record(1, IN_CREATE, "file\0\0\0\0"sv) + record(2, IN_ATTRIB, "") +
                        record(3, IN_DELETE, "odd\n\xff\0\0\0"sv);
    const auto events = parse_inotify_events(buffer);
    REQUIRE(events.size() == 3);
    CHECK(events[0].wd == 1);
    CHECK(events[0].mask == IN_CREATE);
    CHECK(events[0].name == "file");
    CHECK(events[1].name.empty());
    CHECK(events[2].name == "odd\n\xff");
}

TEST_CASE("parse_inotify_events stops at a record that doesn't fit") {
    auto buffer = record(1, IN_CREATE, "abcd");
    CHECK(parse_inotify_events({}).empty());
    CHECK(parse_inotify_events(std::string_view{buffer}.substr(0, 10)).empty());
    CHECK(parse_inotify_events(std::string_view{buffer}.substr(0, buffer.size() - 1)).empty());
    buffer += record(2, IN_CREATE, "x").substr(0, 5);
    CHECK(parse_inotify_events(buffer).size() == 1);
}
