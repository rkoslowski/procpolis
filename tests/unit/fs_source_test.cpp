#include <procpolis/model/world.hpp>
#include <procpolis/sources/fs_source.hpp>

#include "temp_dir.hpp"
#include "world_paths.hpp"

#include <boost/asio/co_spawn.hpp>
#include <boost/asio/detached.hpp>
#include <boost/asio/io_context.hpp>

#include <catch2/catch_test_macros.hpp>
#include <catch2/generators/catch_generators_range.hpp>

#include <linux/xattr.h>
#include <sched.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <sys/xattr.h>
#include <unistd.h>

#include <array>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <format>
#include <fstream>
#include <functional>
#include <map>
#include <random>
#include <stdexcept>
#include <string>
#include <string_view>
#include <system_error>
#include <thread>
#include <utility>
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
    auto roots = sources::open_roots(std::array{path});
    REQUIRE(roots.has_value());
    Scan result;
    sources::FsSource source{std::move(*roots), [&](model::Batch batch) {
                                 for (auto& listing : batch.listings) {
                                     for (const auto& entry : listing.entries) {
                                         result.entries.emplace(entry.name, entry);
                                     }
                                     result.listings.push_back(std::move(listing));
                                 }
                             }};
    result.stats = source.scan({});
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
    CHECK(result.at("out").meta.target == outside.path().string());
    CHECK(result.at("loop").meta.target == ".");
    CHECK(result.at("broken").meta.target == "nowhere");
    CHECK(result.at("out").meta.attrs == proto::FsAttrs{});
    CHECK(result.at("loop").meta.attrs == proto::FsAttrs{});
    CHECK(result.at("broken").meta.attrs == proto::FsAttrs::BrokenLink);
}

TEST_CASE("scan calls a link broken only if its target is certainly missing") {
    if (::geteuid() == 0) {
        SKIP("root ignores permission bits");
    }
    const procpolis::test::TempDir dir;
    fs::create_directory(dir / "closed");
    write(dir / "plain");
    fs::create_symlink("closed/unknown", dir / "hidden");
    fs::create_symlink("plain/below", dir / "not-a-directory");
    fs::create_symlink("circle", dir / "circle");
    fs::create_symlink(std::string(4095, 'x'), dir / "longest");
    fs::permissions(dir / "closed", fs::perms::none);
    const auto result = scan(dir.path());
    fs::permissions(dir / "closed", fs::perms::owner_all); // so TempDir can clean up

    CHECK(result.at("hidden").meta.attrs == proto::FsAttrs{});
    CHECK(result.at("not-a-directory").meta.attrs == proto::FsAttrs::BrokenLink);
    CHECK(result.at("circle").meta.attrs == proto::FsAttrs::BrokenLink);
    CHECK(result.at("longest").meta.target.size() == 4095);
}

namespace {

/// Writes security.capability from a new user namespace, where everyone has the right to. The
/// kernel notes whose namespace it was. Returns false if this system doesn't allow that.
bool grant_capability(const fs::path& path, std::string_view value) {
    const auto uid_map = std::format("0 {} 1", ::getuid());
    const auto gid_map = std::format("0 {} 1", ::getgid());
    const pid_t child = ::fork();
    if (child == 0) {
        if (::unshare(CLONE_NEWUSER) != 0) {
            ::_exit(1);
        }
        // The kernel demands that both the owner and the group of the file exist in there.
        write("/proc/self/setgroups", "deny");
        write("/proc/self/uid_map", uid_map);
        write("/proc/self/gid_map", gid_map);
        ::_exit(::setxattr(path.c_str(), XATTR_NAME_CAPS, value.data(), value.size(), 0));
    }
    int status = 0;
    return child > 0 && ::waitpid(child, &status, 0) == child && WIFEXITED(status) &&
           WEXITSTATUS(status) == 0;
}

} // namespace

TEST_CASE("scan reads the capabilities of executables") {
    const procpolis::test::TempDir dir;
    write(dir / "tool");
    write(dir / "data");
    fs::permissions(dir / "tool", fs::perms{0755});
    // Version 2, effective, permitted = CAP_NET_RAW (bit 13).
    constexpr std::string_view kNetRaw{"\x01\0\0\x02\0\x20\0\0\0\0\0\0\0\0\0\0\0\0\0\0", 20};
    if (!grant_capability(dir / "tool", kNetRaw) || !grant_capability(dir / "data", kNetRaw)) {
        SKIP("this system doesn't let users create namespaces");
    }
    const auto result = scan(dir.path());
    const auto& granted = result.at("tool").meta.capabilities;
    CHECK(granted.permitted == 1U << 13U);
    CHECK(granted.effective);
    CHECK(granted.root_uid == ::getuid());
    // Without an x bit nobody can start it, so nobody looks.
    CHECK(result.at("data").meta.capabilities == proto::Capabilities{});
}

TEST_CASE("scan reads the label, the ACLs and the names of the other extended attributes") {
    const procpolis::test::TempDir dir;
    write(dir / "shared");
    fs::create_directory(dir / "inherits");
    // user:12345:r--, with the mask that every ACL with a named entry needs.
    std::string acl{"\x02\0\0\0", 4};
    for (const auto& [tag, permissions, id] : std::to_array<std::array<std::uint32_t, 3>>(
             {{1, 6, ~0U}, {2, 4, 12345}, {4, 4, ~0U}, {0x10, 4, ~0U}, {0x20, 0, ~0U}})) {
        const auto tag16 = static_cast<std::uint16_t>(tag);
        const auto permissions16 = static_cast<std::uint16_t>(permissions);
        acl.append(reinterpret_cast<const char*>(&tag16), 2);         // NOLINT
        acl.append(reinterpret_cast<const char*>(&permissions16), 2); // NOLINT
        acl.append(reinterpret_cast<const char*>(&id), 4);            // NOLINT
    }
    constexpr std::string_view kNote{"x"};
    if (::setxattr((dir / "shared").c_str(), "system.posix_acl_access", acl.data(), acl.size(),
                   0) != 0 ||
        ::setxattr((dir / "inherits").c_str(), "system.posix_acl_default", acl.data(), acl.size(),
                   0) != 0 ||
        ::setxattr((dir / "shared").c_str(), "user.procpolis.note", kNote.data(), kNote.size(),
                   0) != 0) {
        SKIP("the filesystem of the temporary folder has no ACLs or user attributes");
    }
    const auto result = scan(dir.path());
    const auto& shared = result.at("shared").meta;
    REQUIRE(shared.acl.access.size() == 5);
    CHECK(shared.acl.access[1] ==
          proto::Acl::Entry{.tag = proto::AclTag::User, .permissions = 4, .id = 12345});
    CHECK(shared.acl.defaults.empty());
    CHECK(result.at("inherits").meta.acl.defaults.size() == 5);
    CHECK(shared.xattrs == std::string_view{"user.procpolis.note\0", 20}); // not the ACL's name
    // The label is whatever the policy gave the folder, if there is a policy.
    std::array<char, 256> label{};
    const auto length =
        ::getxattr((dir / "shared").c_str(), XATTR_NAME_SELINUX, label.data(), label.size());
    if (length > 0) {
        CHECK(shared.label.text() ==
              std::string_view{label.data(), static_cast<std::size_t>(length) - 1});
    } else {
        CHECK(shared.label.empty());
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

TEST_CASE("scan reads the start of what can be run, and of libraries, but not of other files") {
    const procpolis::test::TempDir dir;
    write(dir / "tool", "#!/usr/bin/env python3\nprint()\n");
    fs::permissions(dir / "tool", fs::perms{0755});
    write(dir / "libfake.so.1", "not ELF at all");
    write(dir / "notes.txt", "#!/bin/sh\n");
    REQUIRE(::mkfifo((dir / "pipe").c_str(), 0700) ==
            0); // an x bit, and nobody writes: never opened
    const auto result = scan(dir.path());
    CHECK(result.at("tool").meta.program ==
          proto::ProgramInfo{.kind = proto::ContentKind::Script, .interpreter = "python3"});
    CHECK(result.at("libfake.so.1").meta.program ==
          proto::ProgramInfo{.kind = proto::ContentKind::Other, .interpreter = {}});
    CHECK_FALSE(result.at("notes.txt").meta.program);
    CHECK_FALSE(result.at("pipe").meta.program);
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

namespace {

/// The filesystem source and a model on one thread, following a directory.
class Live {
public:
    /// `on_batch` runs whenever the source has reported something, also in the middle of a scan.
    explicit Live(
        const fs::path& path, std::function<void()> on_batch = [] {})
        : source_{roots(path), [this, on_batch = std::move(on_batch)](model::Batch batch) {
                      world_.apply(std::move(batch));
                      procpolis::test::apply(client_, world_.take_delta());
                      on_batch();
                  }} {
        source_.scan({});
        boost::asio::co_spawn(ioc_, source_.follow(), boost::asio::detached);
    }

    /// What a client sees, by path below the root.
    [[nodiscard]] std::map<std::string, proto::FsMeta> state() const {
        return procpolis::test::by_path(client_);
    }
    [[nodiscard]] std::uint32_t id_of(std::string_view name) const {
        for (const auto& [id, known] : client_) {
            if (known.name == name) {
                return id;
            }
        }
        return 0;
    }

    /// Runs until `done` holds. Fails after a generous deadline, for slow CI machines.
    template <typename Predicate>
    [[nodiscard]] bool wait_until(Predicate done) {
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds{10};
        while (!done()) {
            if (std::chrono::steady_clock::now() > deadline) {
                return false;
            }
            ioc_.run_for(std::chrono::milliseconds{10});
        }
        return true;
    }

private:
    static std::vector<sources::FsRoot> roots(const fs::path& path) {
        auto opened = sources::open_roots(std::array{path});
        if (!opened) {
            throw std::runtime_error{opened.error()};
        }
        return std::move(*opened);
    }

    boost::asio::io_context ioc_{1};
    model::World world_;
    procpolis::test::Client client_;
    sources::FsSource source_;
};

/// What a fresh scan finds. Comparing with it shows whether following missed anything.
std::map<std::string, proto::FsMeta> truth(const fs::path& path) {
    return Live{path}.state();
}

constexpr std::string_view kInSync = "in sync";

/// Describes the first difference, or returns kInSync. Three facts are left out, because they
/// change without an inotify event: the space a filesystem allocates later, the link count of names
/// that were not touched themselves, and whether the target of a symlink exists.
std::string difference(std::map<std::string, proto::FsMeta> live,
                       std::map<std::string, proto::FsMeta> truth) {
    for (auto* state : {&live, &truth}) {
        for (auto& [path, meta] : *state) {
            meta.allocated = 0;
            meta.links = 0;
            meta.attrs &= ~proto::FsAttrs::BrokenLink;
        }
    }
    for (const auto& [path, meta] : truth) {
        const auto found = live.find(path);
        if (found == live.end()) {
            return "missing: " + path;
        }
        if (found->second != meta) {
            const auto& old = found->second;
            return std::format("stale: {} (inode {}/{}, size {}/{}, mode {:o}/{:o}, mtime {}/{}, "
                               "target {}/{})",
                               path, old.inode, meta.inode, old.size, meta.size, old.mode,
                               meta.mode, old.mtime, meta.mtime, old.target, meta.target);
        }
    }
    for (const auto& [path, meta] : live) {
        if (!truth.contains(path)) {
            return "should be gone: " + path;
        }
    }
    return std::string{kInSync};
}

/// Waits until the source has caught up with the disk.
std::string catch_up(Live& live, const fs::path& path) {
    (void)live.wait_until([&] { return difference(live.state(), truth(path)) == kInSync; });
    return difference(live.state(), truth(path));
}

} // namespace

TEST_CASE("follow sees files appear, grow, move and vanish") {
    const procpolis::test::TempDir dir;
    fs::create_directory(dir / "sub");
    Live live{dir.path()};
    const auto has = [&](const fs::path& path) {
        return live.state().contains((dir.path() / path).string());
    };

    write(dir / "a", "1");
    REQUIRE(live.wait_until([&] { return has("a"); }));
    const auto id = live.id_of("a");

    write(dir / "a", "12345");
    REQUIRE(live.wait_until([&] { return live.state().at((dir / "a").string()).size == 5; }));

    fs::rename(dir / "a", dir / "sub/b");
    REQUIRE(live.wait_until([&] { return has("sub/b"); }));
    CHECK_FALSE(has("a"));
    CHECK(live.id_of("b") == id);

    fs::remove_all(dir / "sub");
    REQUIRE(live.wait_until([&] { return !has("sub"); }));
    CHECK(live.state().size() == 1);
}

TEST_CASE("follow keeps watching a directory that was renamed") {
    const procpolis::test::TempDir dir;
    fs::create_directories(dir / "one/deep");
    fs::create_directory(dir / "two");
    Live live{dir.path()};
    fs::rename(dir / "one", dir / "two/moved");
    write(dir / "two/moved/deep/new");
    CHECK(catch_up(live, dir.path()) == kInSync);
    // Also after the move has been processed.
    write(dir / "two/moved/deep/later");
    CHECK(catch_up(live, dir.path()) == kInSync);
}

TEST_CASE("follow finds everything in a tree that appears at once") {
    const procpolis::test::TempDir outside;
    fs::create_directories(outside / "tree/x/y");
    write(outside / "tree/x/y/file");
    const procpolis::test::TempDir dir;
    Live live{dir.path()};
    fs::rename(outside / "tree", dir / "tree");
    REQUIRE(catch_up(live, dir.path()) == kInSync);
    CHECK(live.state().size() == 5);

    // Moved out again, and what happens there is none of our business.
    fs::rename(dir / "tree", outside / "tree");
    REQUIRE(live.wait_until([&] { return live.state().size() == 1; }));
    write(outside / "tree/x/y/unseen");
    write(dir / "seen");
    REQUIRE(live.wait_until([&] { return live.state().size() == 2; }));
}

TEST_CASE("a folder that is renamed while its tree is listed keeps all it contains") {
    const procpolis::test::TempDir dir;
    fs::create_directories(dir / "old/inner/deep");
    write(dir / "old/inner/deep/file");
    // So many entries that the scan reports them before it goes into "inner".
    for (int i = 0; i < 2500; ++i) {
        write(dir / "old" / std::to_string(i));
    }
    bool renamed = false;
    Live live{dir.path(), [&] {
                  if (!std::exchange(renamed, true)) {
                      fs::rename(dir / "old", dir / "new");
                  }
              }};
    REQUIRE(catch_up(live, dir.path()) == kInSync);
    CHECK(live.state().contains((dir / "new/inner/deep/file").string()));
    // And it is followed, too.
    write(dir / "new/inner/deep/later");
    CHECK(catch_up(live, dir.path()) == kInSync);
}

TEST_CASE("follow recovers when the kernel drops events") {
    const procpolis::test::TempDir dir;
    Live live{dir.path()};
    // Far more events than the queue holds (16,384 by default), all before the source may read.
    std::ifstream limit_file{"/proc/sys/fs/inotify/max_queued_events"};
    std::size_t limit = 0;
    limit_file >> limit;
    if (limit == 0 || limit > 100'000) {
        SKIP("the event queue is too long to overflow in a test");
    }
    const auto a = dir / "a";
    const auto b = dir / "b";
    write(a);
    for (std::size_t i = 0; i < limit; ++i) {
        fs::rename(i % 2 == 0 ? a : b, i % 2 == 0 ? b : a);
    }
    write(dir / "after");
    CHECK(catch_up(live, dir.path()) == kInSync);
}

namespace {

/// Changes a directory tree at random, the same way for the same seed.
class Churn {
public:
    Churn(fs::path root, std::uint32_t seed) : root_{std::move(root)}, rng_{seed} {}

    std::size_t pick(std::size_t n) {
        return std::uniform_int_distribution<std::size_t>{0, n - 1}(rng_);
    }

    void step() {
        const auto target = random_path(true) / ("n" + std::to_string(pick(30)));
        const auto victim = random_path(false);
        std::error_code ignored; // many random operations are impossible, and that is fine
        switch (pick(9)) {
        case 0:
            fs::create_directory(target, ignored);
            break;
        case 1:
        case 2:
            if (!fs::is_directory(target, ignored)) {
                write(target, std::string(pick(100), 'x'));
            }
            break;
        case 3:
            fs::remove_all(victim, ignored);
            break;
        case 4:
            fs::permissions(victim, fs::perms{pick(2) == 0 ? 0700U : 0750U}, ignored);
            break;
        case 5:
            fs::create_symlink("n" + std::to_string(pick(30)), target, ignored);
            break;
        default:
            fs::rename(victim, target, ignored);
        }
    }

private:
    fs::path random_path(bool want_dir) {
        std::vector<fs::path> candidates;
        if (want_dir) {
            candidates.push_back(root_);
        }
        for (const auto& item : fs::recursive_directory_iterator{root_}) {
            if (!want_dir || item.symlink_status().type() == fs::file_type::directory) {
                candidates.push_back(item.path());
            }
        }
        return candidates.empty() ? fs::path{} : candidates[pick(candidates.size())];
    }

    fs::path root_;
    std::mt19937 rng_;
};

} // namespace

TEST_CASE("follow matches a fresh scan after random operations") {
    const auto seed = GENERATE(range(1U, 9U));
    CAPTURE(seed);
    const procpolis::test::TempDir dir;
    Live live{dir.path()};
    Churn churn{dir.path(), seed};
    for (int i = 0; i < 300; ++i) {
        churn.step();
        if (churn.pick(20) == 0) {
            (void)live.wait_until([n = 0]() mutable { return ++n > 3; }); // let it work midway
        }
    }
    REQUIRE(catch_up(live, dir.path()) == kInSync);
}

TEST_CASE("scan and follow miss nothing while another program is changing files") {
    const auto seed = GENERATE(range(1U, 9U));
    CAPTURE(seed);
    const procpolis::test::TempDir dir;
    Churn churn{dir.path(), seed};
    for (int i = 0; i < 200; ++i) {
        churn.step(); // something to scan
    }
    std::jthread writer{[&](const std::stop_token& stop) {
        for (int i = 0; i < 1000 && !stop.stop_requested(); ++i) {
            churn.step();
        }
    }};
    Live live{dir.path()};
    (void)live.wait_until([n = 0]() mutable { return ++n > 20; });
    writer.join();
    REQUIRE(catch_up(live, dir.path()) == kInSync);
}
