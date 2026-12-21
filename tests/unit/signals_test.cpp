#include <procpolis/sources/signals.hpp>

#include <signal_record.h>

#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <cstddef>
#include <iterator>
#include <span>
#include <string_view>

using namespace procpolis;

namespace {

signal_record record(std::uint32_t cause) {
    signal_record raw{
        .pid = 10, .sender = 20, .number = 15, .cause = cause, .name = {}, .sender_name = {}};
    std::ranges::copy(std::string_view{"get\xff"}, std::begin(raw.name));
    std::ranges::fill(raw.sender_name, 'x'); // fills all of it, without a NUL
    return raw;
}

} // namespace

TEST_CASE("A record of the kernel says who got a signal, and from whom") {
    const auto raw = record(SIGNAL_FROM_PROCESS);
    CHECK(sources::parse_signal(std::as_bytes(std::span{&raw, 1})) ==
          proto::Signal{.pid = 10,
                        .command = "get\xff",
                        .number = 15,
                        .cause = proto::SignalCause::Process,
                        .sender_pid = 20,
                        .sender_command = "xxxxxxxxxxxxxxxx"});
}

TEST_CASE("Records about signals that make no sense are refused") {
    const auto unknown = record(3);
    CHECK_FALSE(sources::parse_signal(std::as_bytes(std::span{&unknown, 1})).has_value());
    const auto whole = record(SIGNAL_OUT_OF_MEMORY);
    const auto bytes = std::as_bytes(std::span{&whole, 1});
    CHECK(sources::parse_signal(bytes).has_value());
    CHECK_FALSE(sources::parse_signal(bytes.first(bytes.size() - 1)).has_value());
    CHECK_FALSE(sources::parse_signal({}).has_value());
}
