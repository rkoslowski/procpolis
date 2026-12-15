#include <procpolis/server/options.hpp>

#include <catch2/catch_test_macros.hpp>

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
    CHECK_FALSE(options->web_root.has_value());
    CHECK(options->allow_origins.empty());
    CHECK_FALSE(options->help);
}

TEST_CASE("parse_options reads every option") {
    const auto options =
        parse({"--port", "0", "--web-root", "web/dist", "--allow-origin", "http://127.0.0.1:5173",
               "--allow-origin", "http://localhost:5173"});
    REQUIRE(options.has_value());
    CHECK(options->port == 0);
    CHECK(options->web_root == "web/dist");
    CHECK(options->allow_origins.size() == 2);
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
