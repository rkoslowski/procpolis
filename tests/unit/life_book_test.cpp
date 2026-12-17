#include <procpolis/sources/life_book.hpp>

#include "fake_system.hpp"

#include <catch2/catch_test_macros.hpp>

#include <sys/stat.h>

#include <chrono>
#include <csignal>
#include <cstdint>
#include <string>
#include <utility>
#include <variant>

using namespace procpolis;
using sources::Exec;
using sources::Exit;
using sources::Fork;

namespace {

std::uint64_t inode_of(const test::FakeSystem& system, const std::string& path) {
    struct stat info{};
    REQUIRE(::stat(system.path(path).c_str(), &info) == 0);
    return info.st_ino;
}

class Scene {
public:
    explicit Scene(const sources::SystemRoot& root) : book_{root} {}

    /// What the model is told about this event.
    model::Pulses happens(std::uint32_t pid, std::variant<Fork, Exec, Exit> event) {
        model::Pulses pulses;
        book_.note({.time = 0, .pid = pid, .started = 0, .event = std::move(event)}, pulses);
        return pulses;
    }
    sources::LifeBook& book() { return book_; }

private:
    sources::LifeBook book_;
};

constexpr int kFailed = 1 << 8;

} // namespace

TEST_CASE("The life of a program is told with its file") {
    const test::FakeSystem system;
    system.write("usr/bin/cc", "x");
    system.link("usr/bin/link", "/usr/bin/cc");
    const auto inode = inode_of(system, "usr/bin/cc");
    const auto root = system.root();
    Scene scene{root};

    CHECK(scene.happens(10, Fork{.parent = 1}) == model::Pulses{});
    const auto started = scene.happens(10, Exec{.inode = inode, .path = "/usr/bin/cc"});
    REQUIRE(started.starts.size() == 1);
    CHECK(started.starts[0].path == "/usr/bin/cc");
    CHECK(started.starts[0].parent_pid == 1);
    REQUIRE(started.starts[0].program.has_value());
    CHECK(started.starts[0].program->ino == inode);

    const auto ended =
        scene.happens(10, Exit{.status = kFailed, .lasted = std::chrono::milliseconds{250}});
    REQUIRE(ended.exits.size() == 1);
    CHECK(ended.exits[0].program == started.starts[0].program);
    CHECK(ended.exits[0].pid == 10);
    CHECK(ended.exits[0].status == kFailed);
    CHECK(ended.exits[0].lasted == 0.25);

    // The same file under another name.
    const auto again = scene.happens(11, Exec{.inode = inode, .path = "/usr/bin/link"});
    CHECK(again.starts.at(0).program == started.starts[0].program);
}

TEST_CASE("A file that isn't the one that was started is not mistaken for it") {
    const test::FakeSystem system;
    system.write("usr/bin/cc", "x");
    system.write("elsewhere/cc", "y");
    const auto other = inode_of(system, "elsewhere/cc");
    const auto root = system.root();
    Scene scene{root};

    // In a container, or replaced since: at this path, we see another file.
    auto start = scene.happens(10, Exec{.inode = other, .path = "/usr/bin/cc"}).starts.at(0);
    CHECK_FALSE(start.program.has_value());
    CHECK(start.path == "/usr/bin/cc");
    // As long as it runs, /proc leads there. That also helps with paths that aren't complete.
    system.link("proc/10/exe", "/elsewhere/cc");
    for (const std::string path : {"/usr/bin/cc", "./cc", ""}) {
        start = scene.happens(10, Exec{.inode = other, .path = path}).starts.at(0);
        REQUIRE(start.program.has_value());
        CHECK(start.program->ino == other);
    }
}

TEST_CASE("A copy of a process is no program of its own, unless it is killed") {
    const test::FakeSystem system;
    const auto root = system.root();
    Scene scene{root};
    scene.happens(10, Exec{.inode = 1, .path = "/bin/sh"});
    scene.happens(11, Fork{.parent = 10});
    CHECK(scene.happens(11, Exit{.status = kFailed}) == model::Pulses{});
    scene.happens(12, Fork{.parent = 10});
    const auto killed = scene.happens(12, Exit{.status = SIGSEGV});
    REQUIRE(killed.exits.size() == 1);
    CHECK(killed.exits[0].path == "/bin/sh");
    // The PID is free again, and nothing about its last owner is left.
    scene.happens(12, Fork{.parent = 999});
    CHECK(scene.happens(12, Exit{.status = SIGKILL}).exits.at(0).path.empty());
}

TEST_CASE("Processes that were there before are learned from /proc") {
    const test::FakeSystem system;
    const auto root = system.root();
    Scene scene{root};
    CHECK(scene.happens(5, Exit{.status = 0}) == model::Pulses{}); // nobody knows what it was
    const model::ProcessSighting old{.pid = 5,
                                     .parent_pid = 1,
                                     .usage = {},
                                     .info = proto::ProcessInfo{.exe = "/usr/bin/old"},
                                     .program = model::FileKey{.dev = 1, .ino = 2}};
    scene.book().learn(old);
    scene.happens(6, Exec{.inode = 1, .path = "/new"});
    auto outdated = old;
    outdated.pid = 6;
    scene.book().learn(outdated); // what the kernel said counts more
    CHECK(scene.happens(5, Exit{}).exits.at(0).program == old.program);
    CHECK(scene.happens(6, Exit{}).exits.at(0).path == "/new");
    scene.book().learn(old);
    scene.book().forget();
    CHECK(scene.happens(5, Exit{}) == model::Pulses{});
}
