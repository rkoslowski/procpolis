#include <procpolis/common/unique_fd.hpp>

#include <catch2/catch_test_macros.hpp>

#include <fcntl.h>
#include <unistd.h>

#include <cerrno>
#include <utility>

using procpolis::common::UniqueFd;

namespace {

bool is_open(int fd) {
    return ::fcntl(fd, F_GETFD) != -1 || errno != EBADF;
}

int open_dev_null() {
    return ::open("/dev/null", O_RDONLY | O_CLOEXEC);
}

} // namespace

TEST_CASE("UniqueFd closes its descriptor at scope exit") {
    int raw = -1;
    {
        UniqueFd fd{open_dev_null()};
        raw = fd.get();
        REQUIRE(fd.valid());
        REQUIRE(is_open(raw));
    }
    CHECK_FALSE(is_open(raw));
}

TEST_CASE("UniqueFd moves ownership") {
    UniqueFd a{open_dev_null()};
    const int raw = a.get();

    UniqueFd b{std::move(a)};
    CHECK_FALSE(a.valid()); // NOLINT(bugprone-use-after-move): checking the moved-from state
    CHECK(b.get() == raw);

    UniqueFd c;
    c = std::move(b);
    CHECK(c.get() == raw);
    CHECK(is_open(raw));
}

TEST_CASE("UniqueFd::reset closes the old descriptor") {
    UniqueFd fd{open_dev_null()};
    const int first = fd.get();
    fd.reset(open_dev_null());
    CHECK_FALSE(is_open(first));
    CHECK(fd.valid());
    fd.reset();
    CHECK_FALSE(fd);
}

TEST_CASE("UniqueFd::release hands the descriptor over without closing it") {
    UniqueFd fd{open_dev_null()};
    const int raw = fd.release();
    CHECK_FALSE(fd.valid());
    CHECK(is_open(raw));
    ::close(raw);
}
