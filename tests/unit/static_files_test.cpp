#include <procpolis/server/static_files.hpp>

#include "temp_dir.hpp"

#include <catch2/catch_test_macros.hpp>

#include <filesystem>
#include <fstream>
#include <string>
#include <string_view>

using procpolis::server::StaticFiles;
using procpolis::test::TempDir;

namespace {

void write(const std::filesystem::path& path, std::string_view content) {
    std::filesystem::create_directories(path.parent_path());
    std::ofstream out{path, std::ios::binary};
    out << content;
}

} // namespace

TEST_CASE("StaticFiles serves the files below the root") {
    const TempDir dir;
    const auto root = dir / "dist";
    write(root / "index.html", "<!doctype html>");
    write(root / "assets" / "app.js", "console.log(1)");

    const auto files = StaticFiles::load(root);
    REQUIRE(files.has_value());
    CHECK(files->size() == 2);

    const auto* index = files->find("/");
    REQUIRE(index != nullptr);
    CHECK(index->body == "<!doctype html>");
    CHECK(index->content_type == "text/html; charset=utf-8");

    const auto* app = files->find("/assets/app.js?v=3");
    REQUIRE(app != nullptr);
    CHECK(app->content_type == "text/javascript; charset=utf-8");

    CHECK(files->find("/missing.js") == nullptr);
    CHECK(files->find("") == nullptr);
}

TEST_CASE("StaticFiles has nothing to offer to path traversal") {
    const TempDir dir;
    const auto root = dir / "dist";
    write(root / "index.html", "ok");
    write(dir / "secret.txt", "secret");

    const auto files = StaticFiles::load(root);
    REQUIRE(files.has_value());
    CHECK(files->find("/../secret.txt") == nullptr);
    CHECK(files->find("/%2e%2e/secret.txt") == nullptr);
    CHECK(files->find("/assets/../index.html") == nullptr);
    CHECK(files->find("//index.html") == nullptr);
    CHECK(files->find("index.html") == nullptr);
}

TEST_CASE("StaticFiles skips symlinks and hidden files") {
    const TempDir dir;
    const auto root = dir / "dist";
    write(root / "index.html", "ok");
    write(dir / "secret.txt", "secret");
    write(root / ".env", "KEY=1");
    write(root / ".git" / "config", "x");
    std::filesystem::create_symlink(dir / "secret.txt", root / "link.txt");
    std::filesystem::create_directory_symlink(dir.path(), root / "up");

    const auto files = StaticFiles::load(root);
    REQUIRE(files.has_value());
    CHECK(files->size() == 1);
    CHECK(files->find("/link.txt") == nullptr);
    CHECK(files->find("/up/secret.txt") == nullptr);
    CHECK(files->find("/.env") == nullptr);
}

TEST_CASE("StaticFiles enforces its limits") {
    const TempDir dir;
    write(dir / "a.txt", "12345");
    write(dir / "b.txt", "12345");

    CHECK_FALSE(StaticFiles::load(dir.path(), {.max_files = 1}).has_value());
    CHECK_FALSE(StaticFiles::load(dir.path(), {.max_file_bytes = 4}).has_value());
    CHECK_FALSE(StaticFiles::load(dir.path(), {.max_total_bytes = 9}).has_value());
    CHECK(StaticFiles::load(dir.path(), {.max_total_bytes = 10}).has_value());
}

TEST_CASE("StaticFiles fails for a missing root") {
    const TempDir dir;
    CHECK_FALSE(StaticFiles::load(dir / "nope").has_value());
}
