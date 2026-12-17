// Counting system calls in a real kernel. Needs root, so `just bpf-test` runs this in a virtual
// machine.

#include <procpolis/sources/syscalls.hpp>

#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>

#include <catch2/catch_test_macros.hpp>

#include <string_view>
#include <utility>

using namespace procpolis;

namespace {

double count_of(const sources::SyscallCounter& counter, std::string_view kind,
                std::string_view name) {
    sources::FactList facts;
    counter.read(facts);
    for (const auto& fact : std::move(facts).take()) {
        if (fact.item == kind && fact.key == name) {
            return fact.number;
        }
    }
    return 0;
}

} // namespace

TEST_CASE("Every system call is counted, also without the rights it needed at the start") {
    const auto counter = sources::SyscallCounter::load();
    if (!counter) {
        FAIL(counter.error());
    }
    const pid_t pid = ::fork();
    REQUIRE(pid >= 0);
    if (pid == 0) {
        constexpr uid_t kNobody = 65534;
        constexpr int kCalls = 1000;
        if (::setuid(kNobody) != 0 || sources::SyscallCounter::load()) {
            ::_exit(1);
        }
        // Nobody else in the machine uses this one.
        const auto before = count_of(*counter, "processes", "getpgid");
        for (int i = 0; i < kCalls; ++i) {
            ::syscall(SYS_getpgid, 0);
        }
        ::_exit(count_of(*counter, "processes", "getpgid") - before == kCalls ? 0 : 2);
    }
    int status = 0;
    REQUIRE(::waitpid(pid, &status, 0) == pid);
    CHECK(status == 0);
}
