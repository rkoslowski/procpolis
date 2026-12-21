// Who reads and writes which file, in a real kernel. Needs root, so `just bpf-test` runs this in a
// virtual machine.

#include <procpolis/sources/accesses.hpp>

#include "must.hpp"
#include "temp_dir.hpp"

#include <fcntl.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <array>
#include <chrono>
#include <iterator>
#include <print>
#include <string>
#include <utility>
#include <vector>

using namespace procpolis;
using namespace std::chrono_literals;
using sources::Access;
using sources::AccessWatch;
using test::must;

namespace {

AccessWatch watch_accesses() {
    auto watch = AccessWatch::load();
    if (!watch) {
        FAIL(watch.error());
    }
    watch->turn(true);
    return std::move(*watch);
}

std::vector<Access> accesses_of(AccessWatch& watch, pid_t pid) {
    std::vector<Access> found;
    for (;;) {
        const auto some = must(watch.read(0ms));
        if (some.empty()) {
            return found;
        }
        std::ranges::copy_if(some, std::back_inserter(found),
                             [&](const Access& access) { return std::cmp_equal(access.pid, pid); });
    }
}

/// In a child, where Catch2 can't report anything: it ends with an error instead.
void expect(ssize_t transferred) {
    if (transferred <= 0) {
        ::_exit(1);
    }
}

/// Runs `work` in another process: what this one does is never told.
pid_t in_child(auto work) {
    const pid_t pid = ::fork();
    REQUIRE(pid >= 0);
    if (pid == 0) {
        work();
        ::_exit(0);
    }
    int status = 0;
    REQUIRE(::waitpid(pid, &status, 0) == pid);
    REQUIRE(status == 0);
    return pid;
}

} // namespace

TEST_CASE("The kernel tells which file is written and read, once") {
    const test::TempDir dir;
    const std::string path = dir / "file";
    auto watch = watch_accesses();
    const auto child = in_child([&] {
        const int file = ::open(path.c_str(), O_RDWR | O_CREAT, 0600);
        std::array<char, 16> text{};
        for (int i = 0; i < 100; ++i) {
            expect(::pwrite(file, text.data(), text.size(), 0));
            expect(::pread(file, text.data(), text.size(), 0));
        }
        // None of these is a file with contents.
        const int numbers = ::open("/proc/self/stat", O_RDONLY);
        expect(::read(numbers, text.data(), text.size()));
    });
    struct stat info{};
    REQUIRE(::stat(path.c_str(), &info) == 0);
    auto got = accesses_of(watch, child);
    for (const Access& access : got) {
        UNSCOPED_INFO(access.path << " inode " << access.inode << " written " << access.written);
    }
    // On overlayfs, there is a second file below each one. Its path leads nowhere, and
    // follow_accesses() doesn't find it either. Kernels before 6.8 give it the path of the file
    // above, so the same is said twice there.
    std::erase_if(got, [&](const Access& access) { return access.path != path; });
    const auto [end, last] = std::ranges::unique(got, {}, &Access::written);
    got.erase(end, last);
    REQUIRE(got.size() == 2);
    CHECK(got[0] == Access{.inode = info.st_ino,
                           .pid = static_cast<std::uint32_t>(child),
                           .written = true,
                           .path = path});
    CHECK_FALSE(got[1].written);
    CHECK(got[1].path == path);

    watch.turn(false);
    const auto unseen = in_child([&] {
        const int file = ::open(path.c_str(), O_RDONLY);
        char byte{};
        expect(::read(file, &byte, 1));
    });
    CHECK(accesses_of(watch, unseen).empty());
}

TEST_CASE("What it costs to watch every read") {
    const test::TempDir dir;
    const std::string path = dir / "file";
    const auto time = [&] {
        // In a child, because this process is left out.
        std::array<int, 2> pipe{};
        REQUIRE(::pipe(pipe.data()) == 0);
        in_child([&] {
            const int file = ::open(path.c_str(), O_RDWR | O_CREAT, 0600);
            char byte{'x'};
            expect(::pwrite(file, &byte, 1, 0));
            constexpr int kReads = 300'000;
            const auto start = std::chrono::steady_clock::now();
            for (int i = 0; i < kReads; ++i) {
                expect(::pread(file, &byte, 1, 0));
            }
            const double each =
                std::chrono::duration<double, std::nano>{std::chrono::steady_clock::now() - start}
                    .count() /
                kReads;
            expect(::write(pipe[1], &each, sizeof each));
        });
        double each = 0;
        REQUIRE(::read(pipe[0], &each, sizeof each) == sizeof each);
        ::close(pipe[0]);
        ::close(pipe[1]);
        return each;
    };
    const double before = time();
    auto watch = watch_accesses();
    const double after = time();
    std::println("one read(): {:.0f} ns, watched {:.0f} ns", before, after);
    CHECK(after < before + 1000); // no more than a microsecond, even in a virtual machine
}
