// The eBPF program in a real kernel. Needs root, so `just bpf-test` runs this in a virtual machine.

#include <procpolis/sources/lives.hpp>

#include <procpolis/model/world.hpp>
#include <procpolis/sources/process_parsers.hpp>
#include <procpolis/sources/processes.hpp>
#include <procpolis/sources/system_root.hpp>

#include "must.hpp"
#include "temp_dir.hpp"

#include <sys/stat.h>
#include <sys/syscall.h>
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
#include <map>
#include <mutex>
#include <ranges>
#include <stop_token>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <variant>
#include <vector>

namespace {

using namespace procpolis;
using namespace std::chrono_literals;
using sources::Exec;
using sources::Exit;
using sources::Fork;
using sources::Life;
using sources::LifeWatch;
using test::must;

LifeWatch watch_lives() {
    auto watch = LifeWatch::load();
    if (!watch) {
        FAIL(watch.error());
    }
    watch->turn(true);
    return std::move(*watch);
}

/// Everything that has happened up to now.
std::vector<Life> read_all(LifeWatch& watch) {
    std::vector<Life> all;
    for (;;) {
        const auto some = must(watch.read(0ms));
        if (some.empty()) {
            return all;
        }
        all.insert(all.end(), some.begin(), some.end());
    }
}

struct Ended {
    pid_t pid{};
    int status{};
};

/// Runs `work` in a process of its own, which must end by itself, and waits for that.
template <typename Work>
Ended in_child(const Work& work) {
    const pid_t pid = ::fork();
    REQUIRE(pid >= 0);
    if (pid == 0) {
        work();
        ::_exit(127);
    }
    int status = 0;
    REQUIRE(::waitpid(pid, &status, 0) == pid);
    return {.pid = pid, .status = status};
}

Ended run(const std::string& program, const std::string& argument = {},
          const std::string& second = {}) {
    return in_child([&] {
        ::execl(program.c_str(), program.c_str(), argument.empty() ? nullptr : argument.c_str(),
                second.empty() ? nullptr : second.c_str(), nullptr);
    });
}

/// What happened to this one process.
std::vector<Life> lives_of(const std::vector<Life>& all, pid_t pid) {
    std::vector<Life> found;
    std::ranges::copy_if(all, std::back_inserter(found),
                         [&](const Life& life) { return std::cmp_equal(life.pid, pid); });
    return found;
}

std::uint64_t inode_of(const std::filesystem::path& path) {
    struct stat info{};
    REQUIRE(::stat(path.c_str(), &info) == 0);
    return info.st_ino;
}

} // namespace

TEST_CASE("A program is seen from its beginning to its end") {
    auto watch = watch_lives();
    struct Case {
        std::string program;
        std::string argument;
        std::string second;
    };
    const std::vector<Case> cases{
        {.program = "/usr/bin/true", .argument = "", .second = ""},
        {.program = "/usr/bin/false", .argument = "", .second = ""},
        {.program = "/usr/bin/bash", .argument = "-c", .second = "exit 3"},
        {.program = "/usr/bin/bash", .argument = "-c", .second = "kill -SEGV $$"},
    };
    for (const auto& [program, argument, second] : cases) {
        INFO(program << ' ' << argument << ' ' << second);
        const auto before = std::chrono::steady_clock::now().time_since_epoch();
        const auto [pid, status] = run(program, argument, second);
        const auto after = std::chrono::steady_clock::now().time_since_epoch();
        const auto lives = lives_of(read_all(watch), pid);

        REQUIRE(lives.size() == 3);
        CHECK(lives[0].event == std::variant<Fork, Exec, Exit>{
                                    Fork{.parent = static_cast<std::uint32_t>(::getpid())}});
        CHECK(lives[1].event ==
              std::variant<Fork, Exec, Exit>{Exec{.inode = inode_of(program), .path = program}});
        REQUIRE(std::holds_alternative<Exit>(lives[2].event));
        const auto exit = std::get<Exit>(lives[2].event);
        CHECK(exit.status == status);
        CHECK(exit.lasted > 0ns);
        CHECK(exit.lasted < after - before);

        // All three are about the same process, in order, and now.
        CHECK(lives[0].started == lives[2].started);
        CHECK(lives[1].started == lives[2].started);
        CHECK(std::ranges::is_sorted(lives, {}, &Life::time));
        CHECK(std::chrono::nanoseconds{lives[0].time} > before);
        CHECK(std::chrono::nanoseconds{lives[2].time} < after);
    }
}

TEST_CASE("A process began at the same time as /proc says") {
    auto watch = watch_lives();
    const pid_t pid = ::fork();
    REQUIRE(pid >= 0);
    if (pid == 0) {
        ::_exit(0);
    }
    // It has ended, but its files are there until somebody waits for it.
    siginfo_t info{};
    REQUIRE(::waitid(P_PID, static_cast<id_t>(pid), &info, WEXITED | WNOWAIT) == 0);
    std::string text;
    std::getline(std::ifstream{"/proc/" + std::to_string(pid) + "/stat"}, text);
    const auto stat = must(sources::parse_process_stat(text));
    REQUIRE(::waitpid(pid, nullptr, 0) == pid);

    const auto lives = lives_of(read_all(watch), pid);
    REQUIRE(lives.size() == 2); // no program was started
    const auto ticks_per_second = static_cast<std::uint64_t>(::sysconf(_SC_CLK_TCK));
    CHECK(lives[0].started / (1'000'000'000 / ticks_per_second) == stat.started);
}

TEST_CASE("A script counts for its interpreter") {
    const test::TempDir dir;
    const auto script = dir / "script";
    std::ofstream{script} << "#!/usr/bin/bash\nexit 0\n";
    std::filesystem::permissions(script, std::filesystem::perms::owner_all);
    auto watch = watch_lives();
    const auto [pid, status] = run(script);
    CHECK(status == 0);
    const auto lives = lives_of(read_all(watch), pid);
    REQUIRE(lives.size() == 3);
    CHECK(std::get<Exec>(lives[1].event) ==
          Exec{.inode = inode_of("/usr/bin/bash"), .path = "/usr/bin/bash"});
}

TEST_CASE("A process with many threads ends once, with the right code") {
    auto watch = watch_lives();
    const auto ends_once = [&](const Ended& child) {
        const auto lives = lives_of(read_all(watch), child.pid);
        CHECK(std::ranges::count_if(lives, [](const Life& life) {
                  return std::holds_alternative<Exit>(life.event);
              }) == 1);
        REQUIRE(!lives.empty());
        REQUIRE(std::holds_alternative<Exit>(lives.back().event));
        CHECK(std::get<Exit>(lives.back().event).status == child.status);
        return lives;
    };
    constexpr int kThreads = 64;
    const auto sleepers = [](auto after) {
        for (int i = 0; i < kThreads; ++i) {
            std::thread{[after] {
                std::this_thread::sleep_for(20ms);
                after();
            }}.detach();
        }
    };
    // They all have to stop at once. Often enough for some to do so at the same moment.
    for (int i = 0; i < 50; ++i) {
        ends_once(in_child([&] {
            sleepers([] {});
            ::_exit(9);
        }));
    }
    // The first thread ends before the others. Which code counts then depends on the kernel: that
    // of the first one, or since 5.19 that of the last one.
    ends_once(in_child([&] {
        sleepers([] { ::syscall(SYS_exit, 5); });
        ::syscall(SYS_exit, 4);
    }));
    // Another thread starts a program: it takes the place of the whole process.
    const auto lives = ends_once(
        in_child([] { std::thread{[] { ::execl("/usr/bin/false", "false", nullptr); }}.join(); }));
    CHECK(lives.size() == 3);
}

TEST_CASE("Nothing is missed in a storm, and nothing is said twice") {
    auto watch = watch_lives();
    constexpr int kPrograms = 1'000;
    const pid_t shell = ::fork();
    REQUIRE(shell >= 0);
    if (shell == 0) {
        const auto loop =
            "for ((i = 0; i < " + std::to_string(kPrograms) + "; i++)); do /usr/bin/true; done";
        ::execl("/usr/bin/bash", "bash", "-c", loop.c_str(), nullptr);
        ::_exit(127);
    }
    std::vector<Life> all;
    while (::waitpid(shell, nullptr, WNOHANG) == 0) {
        all.append_range(must(watch.read(10ms)));
    }
    all.append_range(read_all(watch));
    CHECK(watch.lost() == 0);

    // For each child of the shell: what happened to it, in this order.
    std::map<std::uint32_t, std::string> children;
    for (const auto& life : all) {
        const auto* fork = std::get_if<Fork>(&life.event);
        if (fork != nullptr && std::cmp_equal(fork->parent, shell)) {
            children[life.pid] = "fork";
        } else if (const auto child = children.find(life.pid); child != children.end()) {
            child->second += std::holds_alternative<Exec>(life.event) ? " exec" : " exit";
        }
    }
    CHECK(children.size() == kPrograms);
    CHECK(std::ranges::count(std::views::values(children), "fork exec exit") == kPrograms);
}

TEST_CASE("What nobody reads in time is counted") {
    auto watch = watch_lives();
    const auto [pid, status] =
        run("/usr/bin/bash", "-c", "for ((i = 0; i < 15000; i++)); do (:); done");
    CHECK(status == 0);
    const auto lost = watch.lost();
    CHECK(lost > 0);
    // Every one of them began and ended, and others can have done the same meanwhile.
    CHECK(read_all(watch).size() + lost >= 30'000);
    // After that, it goes on as before.
    const auto child = run("/usr/bin/true");
    CHECK(lives_of(read_all(watch), child.pid).size() == 3);
    CHECK(watch.lost() == lost);
}

TEST_CASE("While nobody watches, nothing is reported") {
    auto watch = watch_lives();
    watch.turn(false);
    run("/usr/bin/true");
    CHECK(read_all(watch).empty());
    watch.turn(true);
    const auto [pid, status] = run("/usr/bin/true");
    CHECK(lives_of(read_all(watch), pid).size() == 3);
}

TEST_CASE("The city hears of programs that are too short to be found") {
    auto watch = watch_lives();
    const sources::SystemRoot system;
    // Everything the source says, as the server would apply it. The passes are so far apart that
    // whatever shows up in between comes from the kernel.
    std::mutex mutex;
    model::World world;
    proto::Happened happened;
    const auto sink = [&](model::Batch batch) {
        const std::scoped_lock lock{mutex};
        world.apply(std::move(batch));
        auto now = world.take_delta().happened;
        happened.starts.append_range(std::move(now.starts));
        happened.ends.append_range(std::move(now.ends));
        happened.lost += now.lost;
    };
    const auto is_known = [&](pid_t pid) {
        const std::scoped_lock lock{mutex};
        return std::ranges::any_of(world.snapshot().processes, [&](const auto& process) {
            return std::cmp_equal(process.pid, pid);
        });
    };
    const auto wait_until = [](const auto& condition) {
        const auto limit = std::chrono::steady_clock::now() + 5s;
        while (!condition() && std::chrono::steady_clock::now() < limit) {
            std::this_thread::sleep_for(5ms);
        }
        return condition();
    };
    std::jthread follower{[&](const std::stop_token& stop) {
        sources::follow_processes(system, 60s, &watch, sink, stop);
    }};
    REQUIRE(wait_until([&] { return is_known(::getpid()); })); // the first pass is done

    for (int i = 0; i < 20; ++i) {
        run("/usr/bin/false");
    }
    const pid_t sleeper = ::fork();
    REQUIRE(sleeper >= 0);
    if (sleeper == 0) {
        ::execl("/usr/bin/sleep", "sleep", "60", nullptr);
        ::_exit(127);
    }
    CHECK(wait_until([&] { return is_known(sleeper); }));
    REQUIRE(::kill(sleeper, SIGKILL) == 0);
    REQUIRE(::waitpid(sleeper, nullptr, 0) == sleeper);
    CHECK(wait_until([&] { return !is_known(sleeper); }));
    follower.request_stop();
    run("/usr/bin/true"); // or it waits for the next event
    follower.join();

    const auto count = [](const auto& items, std::string_view path, auto matches) {
        return std::ranges::count_if(
            items, [&](const auto& item) { return item.path == path && matches(item); });
    };
    const auto any = [](const auto&) { return true; };
    CHECK(happened.lost == 0);
    CHECK(count(happened.starts, "/usr/bin/false", any) == 20);
    CHECK(count(happened.ends, "/usr/bin/false",
                [](const proto::End& end) { return WEXITSTATUS(end.status) == 1; }) == 20);
    CHECK(count(happened.starts, "/usr/bin/sleep",
                [](const proto::Start& start) { return start.parent != 0; }) == 1);
    CHECK(count(happened.ends, "/usr/bin/sleep", [](const proto::End& end) {
              return WTERMSIG(end.status) == SIGKILL && end.process != 0;
          }) == 1);
}

TEST_CASE("It goes on without the rights it needed at the start, but can't start without them") {
    auto watch = watch_lives();
    const auto [pid, status] = in_child([&] {
        constexpr uid_t kNobody = 65534;
        if (::setuid(kNobody) != 0 || LifeWatch::load()) {
            ::_exit(1);
        }
        (void)read_all(watch);
        run("/usr/bin/true");
        const auto lives = read_all(watch);
        ::_exit(lives.size() >= 3 ? 0 : 2);
    });
    CHECK(status == 0);
}
