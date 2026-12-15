#include <procpolis/sources/mounts.hpp>

#include "temp_dir.hpp"

#include <boost/asio/co_spawn.hpp>
#include <boost/asio/detached.hpp>
#include <boost/asio/io_context.hpp>

#include <catch2/catch_test_macros.hpp>

#include <sched.h>
#include <sys/mount.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <chrono>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace asio = boost::asio;
namespace proto = procpolis::proto;
namespace sources = procpolis::sources;
using procpolis::sources::parse_mountinfo;

TEST_CASE("parse_mountinfo reads every field") {
    const auto mounts = parse_mountinfo(
        "50 1 0:41 / / ro,relatime shared:1 - overlay composefs ro,seclabel\n"
        "47 50 0:36 /deploy/etc /etc rw,nosuid shared:2 master:3 - btrfs /dev/nvme0n1p3 rw,ssd\n"
        "60 50 0:50 / /mnt rw - tmpfs tmpfs ro\n"
        "61 50 0:36 / /sysroot ro - btrfs /dev/nvme0n1p3 rw,ssd\n");
    REQUIRE(mounts.size() == 4);
    CHECK(mounts[0].id == 50);
    CHECK(mounts[0].parent == 1);
    CHECK(mounts[0].point == "/");
    CHECK(mounts[0].fs_type == "overlay");
    CHECK(mounts[0].source == "composefs");
    CHECK(mounts[0].read_only);
    CHECK(mounts[1].root == "/deploy/etc");
    CHECK(mounts[1].options == "rw,nosuid");
    CHECK(mounts[1].source == "/dev/nvme0n1p3"); // after two optional fields
    CHECK_FALSE(mounts[1].read_only);
    CHECK(mounts[2].read_only); // the filesystem is, although the mount isn't
    CHECK(mounts[2].fs_read_only);
    CHECK(mounts[3].read_only); // the other way round
    CHECK_FALSE(mounts[3].fs_read_only);
}

TEST_CASE("parse_mountinfo undoes the kernel's escapes") {
    const auto mounts =
        parse_mountinfo("1 0 0:1 / /run/media/My\\040Disk\\134x\\011\xff rw - fuse.a\\040b src rw");
    REQUIRE(mounts.size() == 1);
    CHECK(mounts[0].point == "/run/media/My Disk\\x\t\xff");
    CHECK(mounts[0].fs_type == "fuse.a b");
    // Not an escape: too short, or not octal.
    CHECK(parse_mountinfo("1 0 0:1 / /a\\09\\0 rw - x y rw").at(0).point == "/a\\09\\0");
}

TEST_CASE("parse_mountinfo keeps an empty source") {
    const auto mounts = parse_mountinfo("1 0 0:1 / /a rw - tmpfs  rw\n");
    REQUIRE(mounts.size() == 1);
    CHECK(mounts[0].source.empty());
    CHECK_FALSE(mounts[0].read_only);
}

TEST_CASE("parse_mountinfo skips malformed lines") {
    CHECK(parse_mountinfo("").empty());
    CHECK(parse_mountinfo("\n\n   \n").empty());
    CHECK(parse_mountinfo("1 0 0:1 / /a rw shared:1").empty());            // cut off
    CHECK(parse_mountinfo("x 0 0:1 / /a rw - tmpfs t rw").empty());        // no number
    CHECK(parse_mountinfo("1 99999999999 0:1 / /a rw - t t").empty());     // too large
    CHECK(parse_mountinfo("1 0 0:1 / relative rw - t t rw").empty());      // not a path
    CHECK(parse_mountinfo("bad\n1 0 0:1 / /a rw - t t rw\n").size() == 1); // the rest counts
}

namespace {

constexpr int kPassed = 0;
constexpr int kFailed = 1;
constexpr int kNotAllowed = 77;

/// Mounts a tmpfs on `point` while a MountSource is following. Runs in a process of its own,
/// because it enters a new user and mount namespace, where everyone may mount.
int mount_while_following(const std::string& point) {
    if (::unshare(CLONE_NEWUSER | CLONE_NEWNS) != 0) {
        return kNotAllowed;
    }
    std::vector<std::vector<proto::MountEntry>> tables;
    sources::MountSource source{
        [&](procpolis::model::Batch batch) { tables.push_back(std::move(*batch.mounts)); }};
    source.read();
    if (tables.size() != 1) {
        return kFailed;
    }
    asio::io_context ioc{1};
    asio::co_spawn(ioc, source.follow(), asio::detached);
    ioc.run_for(std::chrono::milliseconds{50});
    if (tables.size() != 1) {
        return kFailed; // reported a change that never happened
    }
    if (::mount("procpolis", point.c_str(), "tmpfs", 0, "size=1m") != 0) {
        return kNotAllowed;
    }
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds{10};
    while (tables.size() == 1 && std::chrono::steady_clock::now() < deadline) {
        ioc.run_for(std::chrono::milliseconds{10});
    }
    const bool found = std::ranges::any_of(tables.back(), [&](const proto::MountEntry& mount) {
        return mount.point == point && mount.source == "procpolis" && mount.fs_type == "tmpfs" &&
               mount.total == 1 << 20 && mount.available == 1 << 20;
    });
    if (!found) {
        return kFailed;
    }

    // A second mount covers the first one. Its numbers must not show up as those of the first.
    if (::mount("cover", point.c_str(), "tmpfs", 0, "size=2m") != 0) {
        return kNotAllowed;
    }
    source.read();
    const auto total = [&](std::string_view name) {
        const auto& table = tables.back();
        const auto at = std::ranges::find(table, name, &proto::MountEntry::source);
        return at == table.end() ? -1 : at->total;
    };
    return total("cover") == 2 << 20 && total("procpolis") == 0 ? kPassed : kFailed;
}

} // namespace

TEST_CASE("MountSource reports a new mount and its free space") {
    const procpolis::test::TempDir dir;
    const pid_t child = ::fork();
    REQUIRE(child >= 0);
    if (child == 0) {
        ::_exit(mount_while_following(dir.path().string()));
    }
    int status = 0;
    REQUIRE(::waitpid(child, &status, 0) == child);
    REQUIRE(WIFEXITED(status));
    if (WEXITSTATUS(status) == kNotAllowed) {
        SKIP("this system doesn't let users create namespaces");
    }
    CHECK(WEXITSTATUS(status) == kPassed);
}
