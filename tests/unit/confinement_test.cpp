#include <procpolis/server/confinement.hpp>

#include "temp_dir.hpp"

#include <catch2/catch_test_macros.hpp>

#include <arpa/inet.h>
#include <fcntl.h>
#include <linux/landlock.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>

#include <array>
#include <cerrno>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <optional>
#include <string>

namespace {

int landlock_version() {
    // NOLINTNEXTLINE(*-vararg)
    return static_cast<int>(
        ::syscall(SYS_landlock_create_ruleset, nullptr, 0, LANDLOCK_CREATE_RULESET_VERSION));
}

/// Whether something that has to be forbidden is.
bool is_refused(int result) {
    return result < 0 && errno == EACCES;
}

/// What a confined process can do. Returns the number of the first expectation that fails, or 0.
int try_everything(const std::string& deletable, const std::string& other) {
    const int open_before = ::open((other + "/log").c_str(), O_WRONLY | O_CREAT | O_CLOEXEC, 0600);
    if (!procpolis::server::confine(deletable)) {
        return 1;
    }
    if (!is_refused(::open("/etc/passwd", O_RDONLY | O_CLOEXEC))) {
        return 2;
    }
    if (!is_refused(::open((deletable + "/new").c_str(), O_WRONLY | O_CREAT | O_CLOEXEC, 0600))) {
        return 3;
    }
    if (!is_refused(::unlink((other + "/file").c_str()))) {
        return 4;
    }
    if (::unlink((deletable + "/file").c_str()) != 0) {
        return 5;
    }
    if (::write(open_before, "x", 1) != 1) {
        return 6;
    }
    constexpr int kFirstWithNetwork = 4;
    if (landlock_version() >= kFirstWithNetwork) {
        const int tcp = ::socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
        sockaddr_in address{};
        address.sin_family = AF_INET;
        address.sin_port = htons(9);
        address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
        // NOLINTNEXTLINE(*-reinterpret-cast): that is how the socket API takes addresses
        const auto* generic = reinterpret_cast<const sockaddr*>(&address);
        if (!is_refused(::connect(tcp, generic, sizeof address))) {
            return 7;
        }
    }
    return 0;
}

} // namespace

TEST_CASE("a confined process reaches nothing but what it has open") {
    if (landlock_version() < 1) {
        SKIP("this kernel has no Landlock");
    }
    const procpolis::test::TempDir deletable;
    const procpolis::test::TempDir other;
    std::ofstream{deletable / "file"} << "1";
    std::ofstream{other / "file"} << "1";

    // In a child, because there is no way back.
    const pid_t child = ::fork();
    REQUIRE(child >= 0);
    if (child == 0) {
        ::_exit(try_everything(deletable.path().string(), other.path().string()));
    }
    int status = 0;
    REQUIRE(::waitpid(child, &status, 0) == child);
    REQUIRE(WIFEXITED(status));
    CHECK(WEXITSTATUS(status) == 0);
    CHECK_FALSE(std::filesystem::exists(deletable / "file"));
    CHECK(std::filesystem::exists(other / "file"));
}
