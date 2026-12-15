#include <procpolis/common/parse.hpp>

#include <catch2/catch_test_macros.hpp>

#include <cstdint>

using procpolis::common::parse_decimal;

TEST_CASE("parse_decimal accepts plain decimal numbers that fit") {
    CHECK(parse_decimal<std::uint16_t>("0") == 0);
    CHECK(parse_decimal<std::uint16_t>("7407") == 7407);
    CHECK(parse_decimal<std::uint16_t>("65535") == 65535);
    CHECK(parse_decimal<std::uint16_t>("007") == 7);
    CHECK(parse_decimal<std::uint64_t>("18446744073709551615") == UINT64_MAX);
}

TEST_CASE("parse_decimal rejects everything else") {
    CHECK_FALSE(parse_decimal<std::uint16_t>(""));
    CHECK_FALSE(parse_decimal<std::uint16_t>("65536"));
    CHECK_FALSE(parse_decimal<std::uint16_t>("-1"));
    CHECK_FALSE(parse_decimal<std::uint16_t>("+1"));
    CHECK_FALSE(parse_decimal<std::uint16_t>(" 1"));
    CHECK_FALSE(parse_decimal<std::uint16_t>("1 "));
    CHECK_FALSE(parse_decimal<std::uint16_t>("0x10"));
    CHECK_FALSE(parse_decimal<std::uint16_t>("1e3"));
    CHECK_FALSE(parse_decimal<std::uint16_t>("12a"));
    CHECK_FALSE(parse_decimal<std::uint64_t>("18446744073709551616"));
}
