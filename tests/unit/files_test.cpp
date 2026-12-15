#include <procpolis/common/files.hpp>

#include "temp_dir.hpp"

#include <catch2/catch_test_macros.hpp>

#include <fcntl.h>
#include <sys/stat.h>

#include <array>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <ranges>
#include <string>
#include <system_error>
#include <utility>

using procpolis::common::create_private_file;
using procpolis::common::MappedFile;
using procpolis::common::write_all;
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

TEST_CASE("create_private_file never touches what is there already") {
    const TempDir dir;
    const auto path = dir / "recordings" / "a.ppr";
    const auto fd = create_private_file(path);
    REQUIRE(fd.has_value());
    REQUIRE(write_all(fd->get(), std::array<std::uint8_t, 3>{'a', 'b', 'c'}));
    CHECK(read_all(path) == "abc");
    CHECK(mode_of(path) == 0600U);
    CHECK(mode_of(path.parent_path()) == 0700U);

    CHECK(create_private_file(path).error() == std::errc::file_exists);
    CHECK(read_all(path) == "abc");
    std::filesystem::create_symlink(dir / "nowhere", dir / "link");
    CHECK(create_private_file(dir / "link").error() == std::errc::file_exists);
    CHECK_FALSE(std::filesystem::exists(dir / "nowhere"));
}

TEST_CASE("write_all reports a full disk") {
    const procpolis::common::UniqueFd full{::open("/dev/full", O_WRONLY | O_CLOEXEC)};
    REQUIRE(full);
    CHECK(write_all(full.get(), std::array<std::uint8_t, 1>{}).error() ==
          std::errc::no_space_on_device);
}

TEST_CASE("MappedFile shows the content of a file") {
    const TempDir dir;
    std::ofstream{dir / "file"} << "content";
    std::ofstream{dir / "empty"} << "";

    auto file = MappedFile::open(dir / "file");
    REQUIRE(file.has_value());
    auto moved = std::move(*file);
    std::filesystem::remove(dir / "file"); // the mapping stays valid
    CHECK(std::string(std::from_range, moved.bytes()) == "content");
    moved = std::move(MappedFile::open(dir / "empty").value());
    CHECK(moved.bytes().empty());

    CHECK(MappedFile::open(dir / "missing").error() == std::errc::no_such_file_or_directory);
    CHECK_FALSE(MappedFile::open(dir.path()).has_value());  // a directory
    CHECK_FALSE(MappedFile::open("/dev/zero").has_value()); // has no end
}
