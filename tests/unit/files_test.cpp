#include <procpolis/common/files.hpp>

#include "temp_dir.hpp"

#include <catch2/catch_test_macros.hpp>

#include <sys/stat.h>

#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <system_error>

using procpolis::common::write_private_file;
using procpolis::test::TempDir;

namespace {

unsigned mode_of(const std::filesystem::path& path) {
    struct stat st{};
    REQUIRE(::lstat(path.c_str(), &st) == 0);
    return st.st_mode & 07777U;
}

std::string read_all(const std::filesystem::path& path) {
    std::ifstream in{path, std::ios::binary};
    return {std::istreambuf_iterator<char>{in}, std::istreambuf_iterator<char>{}};
}

} // namespace

TEST_CASE("write_private_file creates a 0600 file in a 0700 directory") {
    const TempDir dir;
    const auto path = dir / "procpolis" / "token";

    REQUIRE(write_private_file(path, "secret"));
    CHECK(read_all(path) == "secret");
    CHECK(mode_of(path) == 0600U);
    CHECK(mode_of(path.parent_path()) == 0700U);
}

TEST_CASE("write_private_file replaces the content and tightens the mode of an existing file") {
    const TempDir dir;
    const auto path = dir / "token";
    {
        std::ofstream out{path};
        out << "an older and longer content";
    }
    std::filesystem::permissions(path, std::filesystem::perms::all);

    REQUIRE(write_private_file(path, "new"));
    CHECK(read_all(path) == "new");
    CHECK(mode_of(path) == 0600U);
}

TEST_CASE("write_private_file refuses to follow a symlink") {
    const TempDir dir;
    const auto target = dir / "target";
    const auto link = dir / "token";
    {
        std::ofstream out{target};
        out << "untouched";
    }
    std::filesystem::create_symlink(target, link);

    const auto result = write_private_file(link, "secret");
    REQUIRE_FALSE(result);
    CHECK(result.error() == std::errc::too_many_symbolic_link_levels); // ELOOP from O_NOFOLLOW
    CHECK(read_all(target) == "untouched");
}
