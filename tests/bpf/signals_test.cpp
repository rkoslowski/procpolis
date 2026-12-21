// Signals and OOM kills in a real kernel. Needs root, so `just bpf-test` runs this in a virtual
// machine.

#include <procpolis/sources/signals.hpp>

#include "must.hpp"

#include <sys/mman.h>
#include <sys/wait.h>
#include <unistd.h>

#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <chrono>
#include <csignal>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <utility>
#include <vector>

using namespace procpolis;
using namespace std::chrono_literals;
using proto::Signal;
using proto::SignalCause;
using sources::SignalWatch;
using test::must;

namespace {

SignalWatch watch_signals() {
    auto watch = SignalWatch::load();
    if (!watch) {
        FAIL(watch.error());
    }
    watch->turn(true);
    return std::move(*watch);
}

/// Every signal that this process got.
std::vector<Signal> signals_to(SignalWatch& watch, pid_t pid) {
    std::vector<Signal> found;
    for (;;) {
        const auto some = must(watch.read(0ms));
        if (some.empty()) {
            return found;
        }
        std::ranges::copy_if(some, std::back_inserter(found),
                             [&](const Signal& signal) { return std::cmp_equal(signal.pid, pid); });
    }
}

pid_t start(auto work) {
    // Catch2 has handlers of its own for these, until the end of each test. The child would inherit
    // them, and it may get its signal before it could change that.
    for (const int number : {SIGTERM, SIGILL}) {
        ::signal(number, SIG_DFL);
    }
    const pid_t pid = ::fork();
    REQUIRE(pid >= 0);
    if (pid == 0) {
        work();
        ::_exit(0);
    }
    return pid;
}

} // namespace

TEST_CASE("The kernel tells who sent a signal") {
    auto watch = watch_signals();
    const auto child = start([] { ::pause(); });
    REQUIRE(::kill(child, SIGTERM) == 0);
    REQUIRE(::waitpid(child, nullptr, 0) == child);
    const auto got = signals_to(watch, child);
    REQUIRE(got.size() == 1);
    CHECK(got[0].number == SIGTERM);
    CHECK(got[0].cause == SignalCause::Process);
    CHECK(std::cmp_equal(got[0].sender_pid, ::getpid()));
    CHECK(got[0].command == got[0].sender_command); // a copy of this very program
    CHECK_FALSE(got[0].command.empty());
    // This one heard that its child ended (SIGCHLD), which isn't told.
    CHECK(signals_to(watch, ::getpid()).empty());
}

TEST_CASE("What a process does to itself is not told, and what the kernel does is") {
    auto watch = watch_signals();
    const auto child = start([] {
        ::signal(SIGUSR1, SIG_IGN);
        ::raise(SIGUSR1);
        ::alarm(1); // the kernel sends it later, on whatever processor is free
        ::pause();
    });
    REQUIRE(::waitpid(child, nullptr, 0) == child);
    CHECK(signals_to(watch, child).empty());

    // An instruction that no processor knows. Not a null pointer: the sanitizers catch that first.
    const auto broken = start([] { __builtin_trap(); });
    int status = 0;
    REQUIRE(::waitpid(broken, &status, 0) == broken);
    const auto got = signals_to(watch, broken);
    REQUIRE(got.size() == 1);
    CHECK(got[0].number == SIGILL);
    CHECK(got[0].cause == SignalCause::Kernel);
    CHECK(got[0].sender_pid == 0);
    CHECK(got[0].sender_command.empty());
}

TEST_CASE("The kernel tells whom it ends because memory ran out") {
    auto watch = watch_signals();
    if (!watch.sees_victims()) {
        SKIP("this kernel doesn't say whom");
    }
    // A group of its own with a limit, so nobody else is in danger.
    const std::filesystem::path root = "/sys/fs/cgroup";
    const auto group = root / "procpolis-test";
    std::ofstream{root / "cgroup.subtree_control"} << "+memory";
    std::error_code error;
    if (!std::filesystem::create_directory(group, error)) {
        SKIP("no control groups here");
    }
    if (!std::filesystem::exists(group / "memory.max")) {
        // In a container, where this process is in the group at the top, the line above does
        // nothing.
        std::filesystem::remove(group, error);
        SKIP("no limits for memory here");
    }
    std::ofstream{group / "memory.max"} << "20M" << std::flush;
    std::ofstream{group / "memory.swap.max"} << "0" << std::flush;
    const auto child = start([&] {
        std::ofstream{group / "cgroup.procs"} << ::getpid() << std::flush;
        constexpr std::size_t kSize = std::size_t{100} << 20U;
        void* memory = ::mmap(nullptr, kSize, PROT_READ | PROT_WRITE,
                              MAP_PRIVATE | MAP_ANONYMOUS | MAP_POPULATE, -1, 0);
        ::_exit(memory == MAP_FAILED ? 2 : 3);
    });
    int status = 0;
    REQUIRE(::waitpid(child, &status, 0) == child);
    std::filesystem::remove(group, error);
    REQUIRE(WIFSIGNALED(status));
    const auto got = signals_to(watch, child);
    CHECK(std::ranges::count(got, SignalCause::OutOfMemory, &Signal::cause) == 1);
}

TEST_CASE("While nobody watches, no signal is told") {
    auto watch = watch_signals();
    watch.turn(false);
    const auto child = start([] { ::pause(); });
    REQUIRE(::kill(child, SIGTERM) == 0);
    REQUIRE(::waitpid(child, nullptr, 0) == child);
    CHECK(signals_to(watch, child).empty());
}
