#include <procpolis/sensor/sensor.hpp>
#include <procpolis/sensor/view.hpp>

#include "temp_dir.hpp"

#include <catch2/catch_test_macros.hpp>

#include <sched.h>
#include <sys/mount.h>
#include <sys/wait.h>
#include <unistd.h>

#include <array>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <string>

namespace fs = std::filesystem;

namespace {

constexpr int kPassed = 0;
constexpr int kNotAllowed = 77;

/// Covers `dir` with an empty filesystem, as systemd does with /tmp, and looks past it. Returns the
/// number of the first expectation that fails, or 0.
int look_past_own_mounts(const fs::path& dir, std::uint32_t other) {
    if (::unshare(CLONE_NEWNS) != 0 ||
        ::mount(nullptr, "/", nullptr, MS_REC | MS_PRIVATE, nullptr) != 0 ||
        ::mount("cover", dir.c_str(), "tmpfs", 0, nullptr) != 0) {
        return kNotAllowed;
    }
    if (fs::exists(dir / "file")) {
        return 1;
    }
    if (!procpolis::sensor::enter_view_of(other)) {
        return 2;
    }
    if (!fs::exists(dir / "file")) {
        return 3;
    }
    if (!fs::exists(dir / "link")) { // leads to an absolute path
        return 4;
    }
    if (!procpolis::sensor::open_files(std::array{dir}, {})) {
        return 5;
    }
    // The right to do this is gone.
    return ::chroot("/") == 0 && ::chdir("/") == 0 ? 6 : kPassed;
}

int run_and_wait(const auto& work) {
    const pid_t child = ::fork();
    if (child == 0) {
        ::_exit(work());
    }
    int status = 0;
    return child > 0 && ::waitpid(child, &status, 0) == child && WIFEXITED(status)
               ? WEXITSTATUS(status)
               : -1;
}

} // namespace

TEST_CASE("the sensor sees the files as another process does, and can't change that again") {
    const procpolis::test::TempDir dir;
    std::ofstream{dir.path() / "file"} << "x";
    fs::create_symlink(dir.path() / "file", dir.path() / "link");

    // One process in a user namespace, where everyone has all rights, and one below it with mounts
    // of its own.
    const int result = run_and_wait([&] {
        if (::unshare(CLONE_NEWUSER | CLONE_NEWNS) != 0) {
            return kNotAllowed;
        }
        const auto other = static_cast<std::uint32_t>(::getpid());
        return run_and_wait([&] { return look_past_own_mounts(dir.path(), other); });
    });
    if (result == kNotAllowed) {
        SKIP("this system doesn't let users create namespaces");
    }
    CHECK(result == kPassed);
}

TEST_CASE("without the right to do so, the view stays as it is") {
    if (::geteuid() == 0) {
        SKIP("root may do this");
    }
    CHECK_FALSE(procpolis::sensor::enter_view_of(static_cast<std::uint32_t>(::getpid())));
}
