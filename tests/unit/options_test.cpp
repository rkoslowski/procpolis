#include <procpolis/sensor/options.hpp>
#include <procpolis/server/options.hpp>

#include <catch2/catch_test_macros.hpp>

#include <filesystem>
#include <string_view>
#include <vector>

using namespace procpolis::server;

namespace {

auto parse(std::vector<std::string_view> args) {
    return parse_options(args);
}

} // namespace

TEST_CASE("parse_options defaults") {
    const auto options = parse({});
    REQUIRE(options.has_value());
    CHECK(options->port == 7407);
    CHECK(options->sensor == "/run/procpolis/sensor.sock");
    CHECK_FALSE(options->web_root.has_value());
    CHECK(options->allow_origins.empty());
    CHECK_FALSE(options->help);
}

TEST_CASE("parse_options reads every option") {
    const auto options = parse({"--port", "0", "--web-root", "web/dist", "--allow-origin",
                                "http://127.0.0.1:5173", "--allow-origin", "http://localhost:5173",
                                "--sensor", "/tmp/s", "--record", "recordings/a.ppr"});
    REQUIRE(options.has_value());
    CHECK(options->port == 0);
    CHECK(options->web_root == "web/dist");
    CHECK(options->allow_origins.size() == 2);
    CHECK(options->sensor == "/tmp/s");
    CHECK(options->record == "recordings/a.ppr");
}

TEST_CASE("parse_options rejects bad input") {
    CHECK_FALSE(parse({"--port"}).has_value());
    CHECK_FALSE(parse({"--port", "65536"}).has_value());
    CHECK_FALSE(parse({"--port", "-1"}).has_value());
    CHECK_FALSE(parse({"--port", "80x"}).has_value());
    CHECK_FALSE(parse({"--port", ""}).has_value());
    CHECK_FALSE(parse({"--allow-origin", "https://example.com"}).has_value());
    CHECK_FALSE(parse({"--allow-origin", "*"}).has_value());
    CHECK_FALSE(parse({"--verbose"}).has_value());
}

TEST_CASE("parse_options --help") {
    const auto options = parse({"--help"});
    REQUIRE(options.has_value());
    CHECK(options->help);
}

TEST_CASE("the sensor's parse_options") {
    const auto parse = [](std::vector<std::string_view> args) {
        return procpolis::sensor::parse_options(args);
    };
    const auto options =
        parse({"--root", "/a", "--root", "/b", "--exclude", "/a/x", "--socket", "/tmp/s", "--user",
               "1000", "--view-of", "1", "--syscalls", "--accesses"});
    REQUIRE(options.has_value());
    CHECK(options->roots == std::vector<std::filesystem::path>{"/a", "/b"});
    CHECK(options->excludes == std::vector<std::filesystem::path>{"/a/x"});
    CHECK(options->socket == "/tmp/s");
    CHECK(options->user == 1000);
    CHECK(options->view_of == 1);
    CHECK(options->syscalls);
    CHECK(options->accesses);
    CHECK_FALSE(parse({"--root", "/a"})->accesses);
    CHECK_FALSE(parse({"--root", "/a"})->syscalls); // they cost all programs something

    CHECK(parse({"--root", "/a"})->socket == "/run/procpolis/sensor.sock");
    CHECK(parse({"--help"}).has_value());
    CHECK_FALSE(parse({}).has_value()); // there is nothing to show
    CHECK_FALSE(parse({"--root"}).has_value());
    CHECK_FALSE(parse({"--root", "/a", "--user", "root"}).has_value());
    CHECK_FALSE(parse({"--root", "/a", "--user", "-1"}).has_value());
    CHECK_FALSE(parse({"--root", "/a", "--port", "1"}).has_value());
    CHECK_FALSE(parse({"--root", "/a", "--view-of", "0"}).has_value());
    CHECK_FALSE(parse({"--root", "/a", "--view-of", "self"}).has_value());
}
