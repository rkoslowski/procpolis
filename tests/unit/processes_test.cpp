#include <procpolis/sources/fs_source.hpp>
#include <procpolis/sources/process_parsers.hpp>
#include <procpolis/sources/processes.hpp>

#include "fake_system.hpp"

#include <catch2/catch_test_macros.hpp>

#include <fcntl.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <csignal>
#include <cstdint>
#include <filesystem>
#include <format>
#include <iterator>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

using namespace procpolis;
using sources::parse_process_stat;

namespace {

/// A line of /proc/PID/stat in which the interesting numbers are all different.
std::string stat_line(std::uint32_t pid, std::string_view name, std::uint64_t started = 500,
                      char state = 'S', std::uint32_t flags = 0) {
    return std::format("{} ({}) {} 7 1 1 0 -1 {} 1 2 3 4 250 150 99 98 20 0 12 0 {} 1000000 25 "
                       "18446744073709551615 1 1 0 0 0 0 0 0 0 0 0 0 17 6 0 0 0 0 0\n",
                       pid, name, state, flags, started);
}

constexpr std::uint32_t kKernelThread = 0x00200000 | 0x40;

/// What is in an optional or an expected. Fails the test if there is nothing.
template <typename Maybe>
auto must(Maybe maybe) {
    if (!maybe) {
        throw std::logic_error{"there is nothing"};
    }
    return *std::move(maybe);
}

sources::ProcessStat parse(std::string_view text) {
    return must(parse_process_stat(text));
}

model::ProcessSighting find(const model::ProcessPass& pass, std::uint32_t pid) {
    const auto found = std::ranges::find(pass.processes, pid, &model::ProcessSighting::pid);
    if (found == pass.processes.end()) {
        throw std::logic_error{"there is no such process"};
    }
    return *found;
}

/// A program that runs for as long as the test needs it.
class Child {
public:
    explicit Child(const std::string& program, const std::string& argument) {
        std::array<int, 2> ready{};
        REQUIRE(::pipe2(ready.data(), O_CLOEXEC) == 0);
        pid_ = ::fork();
        if (pid_ == 0) {
            ::execl(program.c_str(), program.c_str(), argument.c_str(), nullptr);
            ::_exit(127);
        }
        ::close(ready[1]);
        char byte{};
        REQUIRE(::read(ready[0], &byte, 1) == 0); // when exec closes the other end
        ::close(ready[0]);
    }
    ~Child() {
        ::kill(pid_, SIGKILL);
        ::waitpid(pid_, nullptr, 0);
    }
    Child(const Child&) = delete;
    Child& operator=(const Child&) = delete;
    Child(Child&&) = delete;
    Child& operator=(Child&&) = delete;

    [[nodiscard]] std::uint32_t pid() const { return static_cast<std::uint32_t>(pid_); }

private:
    pid_t pid_{};
};

} // namespace

TEST_CASE("parse_process_stat reads the fields that are used") {
    const auto text = stat_line(42, "bash", 1234, 'R');
    const auto stat = parse(text);
    CHECK(stat.name == "bash");
    CHECK(stat.state == 'R');
    CHECK(stat.parent == 7);
    CHECK_FALSE(stat.is_kernel_thread);
    CHECK(stat.user == 250);
    CHECK(stat.system == 150);
    CHECK(stat.threads == 12);
    CHECK(stat.started == 1234);
    CHECK(stat.memory_pages == 25);
    CHECK(parse(stat_line(2, "kthreadd", 1, 'S', kKernelThread)).is_kernel_thread);
}

TEST_CASE("A process can't lie about itself through its name") {
    for (const std::string_view name :
         {") R 1 1 1 1 1 1 1", "a) (b", "((", "))", "", " ", "line\nbreak", "\xff\xfe"}) {
        const auto text = stat_line(42, name);
        const auto stat = parse(text);
        CHECK(stat.name == name);
        CHECK(stat.state == 'S');
        CHECK(stat.parent == 7);
    }
}

TEST_CASE("parse_process_stat rejects what is no such line") {
    const auto whole = stat_line(42, "bash");
    for (const std::string_view text :
         {"", "42", "42 bash S 1", "42 (bash", ")(", "42 (bash) ", "42 (bash) S -1 1 1 1 1 1 1 1",
          "42 (bash) SS 7 1 1 0 -1 0 1 2 3 4 250 150 99 98 20 0 12 0 1 1 25"}) {
        CHECK_FALSE(parse_process_stat(text).has_value());
    }
    // Cut off anywhere before the last field that is used.
    for (std::size_t length = 0; length < whole.find(" 25 "); ++length) {
        CHECK_FALSE(parse_process_stat(std::string_view{whole}.substr(0, length)).has_value());
    }
}

TEST_CASE("ProcessSource reads everything about a process when it is new") {
    const test::FakeSystem system;
    system.write("usr/bin/bash", "");
    system.write("proc/42/stat", stat_line(42, "bash", 1234));
    system.write("proc/42/cmdline", std::string{"bash\0-c\0x y\0", 12});
    system.link("proc/42/exe", "../../usr/bin/bash");
    system.link("proc/42/cwd", "/srv");
    system.link("proc/42/root", "/");
    system.write("proc/2/stat", stat_line(2, "kthreadd", 1, 'S', kKernelThread));
    system.write("proc/uptime", "1 1");  // not a process
    system.write("proc/99/nothing", ""); // ended while the directory was read
    const auto root = system.root();
    sources::ProcessSource source{root};

    const auto pass = must(source.read());
    CHECK(pass.read_ns > 0);
    CHECK(pass.processes.size() == 2);
    const auto bash = find(pass, 42);
    CHECK(bash.parent_pid == 7);
    CHECK(bash.started == 1234.0 / static_cast<double>(::sysconf(_SC_CLK_TCK)));
    CHECK(bash.usage.threads == 12);
    CHECK(bash.usage.memory == 25.0 * static_cast<double>(::sysconf(_SC_PAGESIZE)));
    CHECK(bash.usage.state == 'S');
    CHECK(must(bash.info) == proto::ProcessInfo{.name = "bash",
                                                .command = std::string{"bash\0-c\0x y\0", 12},
                                                .exe = "../../usr/bin/bash",
                                                .cwd = "/srv",
                                                .root = "/"});
    CHECK(bash.program.has_value());
    const auto kernel = find(pass, 2);
    CHECK(must(kernel.info) ==
          proto::ProcessInfo{.flags = proto::ProcessFlags::KernelThread, .name = "kthreadd"});
    CHECK_FALSE(kernel.program.has_value());
}

TEST_CASE("ProcessSource reads details again when there is a reason") {
    const test::FakeSystem system;
    const auto is_detailed = [&](sources::ProcessSource& source) {
        return find(must(source.read()), 42).info.has_value();
    };
    system.write("proc/42/stat", stat_line(42, "bash"));
    const auto root = system.root();
    sources::ProcessSource source{root};
    CHECK(is_detailed(source));
    int details = 0;
    for (int i = 0; i < 10; ++i) {
        details += is_detailed(source) ? 1 : 0;
    }
    CHECK(details == 1);          // everyone has their turn
    while (is_detailed(source)) { // away from the next turn
    }

    SECTION("it runs another program, so it has another name") {
        system.write("proc/42/stat", stat_line(42, "ls"));
        CHECK(is_detailed(source));
    }
    SECTION("it is another process with the same PID") {
        std::filesystem::resize_file(system.path("proc/42/stat"),
                                     0); // what is open answers no more
        std::filesystem::rename(system.path("proc/42"), system.path("ended"));
        system.write("proc/42/stat", stat_line(42, "bash", 501));
        const auto other = find(must(source.read()), 42);
        CHECK(other.info.has_value());
        CHECK(other.started > 5);
    }
    SECTION("it is gone for one pass") {
        std::filesystem::remove_all(system.path("proc/42"));
        CHECK(must(source.read()).processes.empty());
        system.write("proc/42/stat", stat_line(42, "bash"));
        CHECK(is_detailed(source));
    }
    SECTION("but never after it has ended: there is nothing left to read") {
        system.write("proc/42/stat", stat_line(42, "bash", 500, 'Z'));
        for (int i = 0; i < 12; ++i) {
            CHECK_FALSE(is_detailed(source));
        }
    }
}

TEST_CASE("ProcessSource cuts off a very long command line") {
    const test::FakeSystem system;
    system.write("proc/42/stat", stat_line(42, "java"));
    system.write("proc/42/cmdline", std::string(100'000, 'x'));
    const auto root = system.root();
    sources::ProcessSource source{root};
    CHECK(must(find(must(source.read()), 42).info).command.size() == 4096);
}

TEST_CASE("ProcessSource says so when it can't look, instead of finding nobody") {
    const test::FakeSystem system; // without /proc
    system.write("etc/hostname", "x");
    const auto root = system.root();
    sources::ProcessSource source{root};
    CHECK_FALSE(source.read().has_value());
}

TEST_CASE("ProcessSource finds real processes and the files they run") {
    const test::TempDir dir;
    // A copy, so that the test can delete it.
    std::filesystem::copy_file("/usr/bin/sleep", dir / "nap");
    auto roots = sources::open_roots(std::array{dir.path()});
    REQUIRE(roots.has_value());
    std::vector<model::Entry> files;
    sources::FsSource scanner{std::move(*roots), [&](model::Batch batch) {
                                  for (auto& listing : batch.listings) {
                                      std::ranges::move(listing.entries, std::back_inserter(files));
                                  }
                              }};
    scanner.scan({});
    const auto file = std::ranges::find(files, "nap", &model::Entry::name);
    REQUIRE(file != files.end());

    const Child child{dir / "nap", "1000"};
    const sources::SystemRoot root;
    sources::ProcessSource source{root};
    const auto nap = find(must(source.read()), child.pid());
    CHECK(std::cmp_equal(nap.parent_pid, ::getpid()));
    CHECK(nap.started > 0);
    CHECK(nap.program == file->key);
    const auto info = must(nap.info);
    CHECK(info.name == "nap");
    CHECK(info.exe == (dir / "nap").string());
    CHECK(info.command == (dir / "nap").string() + std::string{"\0001000\0", 6});
    CHECK(info.cwd == std::filesystem::current_path());
    CHECK(info.flags == proto::ProcessFlags{});

    std::filesystem::remove(dir / "nap");
    sources::ProcessSource fresh{root};
    const auto deleted = must(find(must(fresh.read()), child.pid()).info);
    CHECK(deleted.flags == proto::ProcessFlags::ProgramDeleted);
    CHECK(deleted.exe == (dir / "nap").string());
}
