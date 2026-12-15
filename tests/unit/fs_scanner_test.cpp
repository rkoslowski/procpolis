#include <procpolis/sources/fs_scanner.hpp>

#include "temp_dir.hpp"

#include <catch2/catch_test_macros.hpp>

#include <sys/stat.h>
#include <unistd.h>

#include <array>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <map>
#include <string>
#include <string_view>
#include <vector>

namespace fs = std::filesystem;
namespace model = procpolis::model;
namespace proto = procpolis::proto;
namespace sources = procpolis::sources;

namespace {

void write(const fs::path& path, std::string_view content = "") {
    std::ofstream out{path, std::ios::binary};
    out << content;
}

struct Scan {
    sources::ScanStats stats;
    std::vector<model::Listing> listings;
    /// All entries by name; the tests use each name once, except for hard links.
    std::multimap<std::string, model::Entry> entries;

    [[nodiscard]] const model::Entry& at(const std::string& name) const {
        REQUIRE(entries.count(name) == 1);
        return entries.find(name)->second;
    }
};

Scan scan(const fs::path& path) {
    const auto roots = sources::open_roots(std::array{path});
    REQUIRE(roots.has_value());
    Scan result;
    result.stats = sources::scan(roots->front(), [&](model::Listing listing) {
        for (const auto& entry : listing.entries) {
            result.entries.emplace(entry.name, entry);
        }
        result.listings.push_back(std::move(listing));
    });
    return result;
}

} // namespace

TEST_CASE("scan reports files, directories and their metadata") {
    const procpolis::test::TempDir dir;
    fs::create_directories(dir / "a/b");
    write(dir / "a/b/file", "12345");
    fs::permissions(dir / "a/b/file", fs::perms{0640});

    const auto result = scan(dir.path());
    CHECK(result.stats.directories == 3);
    CHECK(result.stats.unreadable == 0);
    CHECK(result.stats.failed == 0);
    const auto& file = result.at("file");
    CHECK(file.meta.kind == proto::EntityKind::File);
    CHECK(file.meta.size == 5);
    CHECK(file.meta.mode == (S_IFREG | 0640));
    CHECK(file.meta.uid == ::geteuid());
    CHECK(file.meta.links == 1);
    CHECK(file.meta.mtime > 1.6e9);
    CHECK(result.at("b").meta.kind == proto::EntityKind::Dir);
    // Parents come first, and each listing names its directory by key.
    REQUIRE(result.listings.size() == 3);
    CHECK(result.listings[1].dir == result.at("a").key);
    CHECK(result.listings[2].dir == result.at("b").key);
}

TEST_CASE("scan reports symlinks without following them") {
    const procpolis::test::TempDir outside;
    write(outside / "secret");
    const procpolis::test::TempDir dir;
    fs::create_directory_symlink(outside.path(), dir / "out");
    fs::create_directory_symlink(".", dir / "loop");
    fs::create_symlink("nowhere", dir / "broken");

    const auto result = scan(dir.path());
    CHECK(result.stats.directories == 1);
    CHECK(result.entries.size() == 3);
    for (const auto* name : {"out", "loop", "broken"}) {
        CHECK(S_ISLNK(result.at(name).meta.mode));
        CHECK(result.at(name).meta.kind == proto::EntityKind::File);
    }
}

TEST_CASE("scan gives all hard links of a file the same key") {
    const procpolis::test::TempDir dir;
    write(dir / "one");
    fs::create_hard_link(dir / "one", dir / "two");
    const auto result = scan(dir.path());
    CHECK(result.at("one").key == result.at("two").key);
    CHECK(result.at("one").meta.links == 2);
}

TEST_CASE("scan keeps names that are not text, and reports a FIFO") {
    const procpolis::test::TempDir dir;
    const std::string odd{"odd\n\xff\xfe"};
    write(dir.path() / odd);
    REQUIRE(::mkfifo((dir / "pipe").c_str(), 0600) == 0);
    const auto result = scan(dir.path());
    CHECK(result.entries.count(odd) == 1);
    CHECK(S_ISFIFO(result.at("pipe").meta.mode));
}

TEST_CASE("scan reads a directory larger than one getdents64 buffer") {
    const procpolis::test::TempDir dir;
    constexpr std::size_t kFiles = 3000;
    for (std::size_t i = 0; i < kFiles; ++i) {
        write(dir / ("a-rather-long-file-name-to-fill-the-buffer-" + std::to_string(i)));
    }
    CHECK(scan(dir.path()).entries.size() == kFiles);
}

TEST_CASE("scan marks directories it may not read") {
    if (::geteuid() == 0) {
        SKIP("root ignores permission bits");
    }
    const procpolis::test::TempDir dir;
    fs::create_directory(dir / "closed");
    fs::create_directory(dir / "names-only");
    write(dir / "names-only/hidden");
    fs::permissions(dir / "closed", fs::perms::none);
    fs::permissions(dir / "names-only", fs::perms::owner_read);

    const auto result = scan(dir.path());
    fs::permissions(dir / "closed", fs::perms::owner_all); // so TempDir can clean up
    fs::permissions(dir / "names-only", fs::perms::owner_all);

    CHECK(result.stats.unreadable == 2);
    CHECK(result.stats.failed == 0);
    CHECK(result.entries.count("hidden") == 0);
    for (const auto& listing : result.listings) {
        CHECK(listing.unreadable == (listing.dir != result.listings.front().dir));
    }
}

TEST_CASE("open_roots refuses missing, non-directory and overlapping roots") {
    const procpolis::test::TempDir dir;
    fs::create_directories(dir / "in/ner");
    fs::create_directory(dir / "in-other"); // shares a name prefix, but is not inside
    write(dir / "file");
    fs::create_directory_symlink(dir / "in", dir / "link");

    const auto ok = [](std::vector<fs::path> paths) {
        return sources::open_roots(paths).has_value();
    };
    CHECK(ok({dir / "in", dir / "in-other"}));
    CHECK_FALSE(ok({dir / "missing"}));
    CHECK_FALSE(ok({dir / "file"}));
    CHECK_FALSE(ok({dir / "in", dir / "in/ner"}));
    CHECK_FALSE(ok({dir / "in/ner", dir / "in"}));
    CHECK_FALSE(ok({dir / "in", dir / "link"})); // the same directory by another path
}
