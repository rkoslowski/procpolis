#include <procpolis/sources/accesses.hpp>

#include <access_record.h>

#include "must.hpp"

#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <cstddef>
#include <iterator>
#include <span>
#include <string_view>

using namespace procpolis;
using test::must;

TEST_CASE("A record of the kernel says who uses which file") {
    access_record raw{.inode = 7, .pid = 10, .written = 1, .path_size = 5, .path = {}};
    std::ranges::copy(std::string_view{"/a\xff!"}, std::begin(raw.path));
    const auto bytes = std::as_bytes(std::span{&raw, 1});
    CHECK(sources::parse_access(bytes) ==
          sources::Access{.inode = 7, .pid = 10, .written = true, .path = "/a\xff!"});
    CHECK_FALSE(sources::parse_access(bytes.first(bytes.size() - 1)).has_value());

    // The length is wrong, or there is no path because it was too long.
    raw.path_size = 60000;
    std::ranges::fill(raw.path, 'x');
    CHECK(must(sources::parse_access(bytes)).path.size() == ACCESS_PATH_SIZE);
    raw.path_size = 0;
    CHECK(must(sources::parse_access(bytes)).path.empty());
}
