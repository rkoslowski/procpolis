#include <procpolis/sources/capabilities.hpp>

#include <catch2/catch_test_macros.hpp>

#include <linux/capability.h>

#include <cstdint>
#include <initializer_list>
#include <string>

using procpolis::proto::Capabilities;
using procpolis::sources::parse_capabilities;

namespace {

/// The attribute as it is stored: 32-bit words, lowest byte first.
std::string words(std::initializer_list<std::uint32_t> values) {
    std::string bytes;
    for (const auto value : values) {
        for (unsigned shift = 0; shift < 32; shift += 8) {
            bytes += static_cast<char>(value >> shift & 0xffU);
        }
    }
    return bytes;
}

} // namespace

TEST_CASE("parse_capabilities reads both versions the kernel hands out") {
    // What tools such as ping carry: cap_net_raw=ep
    CHECK(parse_capabilities(
              words({VFS_CAP_REVISION_2 | VFS_CAP_FLAGS_EFFECTIVE, 1U << CAP_NET_RAW, 0, 0, 0})) ==
          Capabilities{.permitted = 1U << CAP_NET_RAW, .effective = true});
    // Capabilities above 31 are in the second pair of words.
    CHECK(parse_capabilities(words({VFS_CAP_REVISION_3, 1, 2, 1U << (CAP_BPF - 32U), 0x8000'0000U,
                                    100'000})) == Capabilities{.permitted = 1ULL << CAP_BPF | 1U,
                                                               .inheritable = 1ULL << 63U | 2U,
                                                               .root_uid = 100'000});
}

TEST_CASE("parse_capabilities rejects what it doesn't know") {
    CHECK_FALSE(parse_capabilities(""));
    CHECK_FALSE(parse_capabilities("\x01"));
    CHECK_FALSE(parse_capabilities(words({VFS_CAP_REVISION_1, 1, 0})));
    CHECK_FALSE(parse_capabilities(words({VFS_CAP_REVISION_2, 1, 0, 0})));             // cut off
    CHECK_FALSE(parse_capabilities(words({VFS_CAP_REVISION_2, 1, 0, 0, 0, 7})));       // too long
    CHECK_FALSE(parse_capabilities(words({VFS_CAP_REVISION_3, 1, 0, 0, 0})));          // no root
    CHECK_FALSE(parse_capabilities(words({0x0400'0000U, 1, 0, 0, 0})));                // version 4
    CHECK_FALSE(parse_capabilities(words({VFS_CAP_REVISION_3, 1, 0, 0, 0, 7}) + 'x')); // odd length
}
