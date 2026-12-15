#include <procpolis/common/token.hpp>

#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <string>

using procpolis::common::make_token;
using procpolis::common::tokens_equal;

TEST_CASE("make_token returns 64 lowercase hex digits") {
    const auto token = make_token();
    REQUIRE(token.has_value());
    CHECK(token->size() == 64);
    CHECK(std::ranges::all_of(
        *token, [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'); }));
}

TEST_CASE("make_token returns a different token every time") {
    const auto a = make_token();
    const auto b = make_token();
    REQUIRE(a.has_value());
    REQUIRE(b.has_value());
    CHECK(*a != *b);
}

TEST_CASE("tokens_equal") {
    const std::string secret(64, 'a');

    CHECK(tokens_equal(secret, secret));
    CHECK_FALSE(tokens_equal("", secret));
    CHECK_FALSE(tokens_equal(secret.substr(0, 63), secret));
    CHECK_FALSE(tokens_equal(secret + "a", secret));

    std::string last_differs = secret;
    last_differs.back() = 'b';
    CHECK_FALSE(tokens_equal(last_differs, secret));

    // A candidate that is the secret followed by a NUL must not pass.
    CHECK_FALSE(tokens_equal(secret + std::string(1, '\0'), secret));
}
