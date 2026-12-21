#include <procpolis/sources/fs_source.hpp>
#include <procpolis/sources/process_parsers.hpp>
#include <procpolis/sources/processes.hpp>

#include "fake_system.hpp"
#include "must.hpp"

#include <catch2/catch_test_macros.hpp>

#include <fcntl.h>
#include <sys/mman.h>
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
    return std::format(
        "{} ({}) {} 7 41 40 34816 -1 {} 1 2 3 4 250 150 99 98 20 0 12 0 {} 1000000 25 "
        "18446744073709551615 1 1 0 0 0 0 0 0 0 0 0 0 17 6 0 0 0 0 0\n",
        pid, name, state, flags, started);
}

constexpr std::uint32_t kKernelThread = 0x00200000 | 0x40;

/// /proc/PID/status of a program that has given up most rights, shortened.
constexpr std::string_view kStatus = "Name:\ta\\nUid:\t0\n"
                                     "State:\tS (sleeping)\n"
                                     "Tgid:\t42\n"
                                     "Pid:\t43\n"
                                     "TracerPid:\t77\n"
                                     "Uid:\t1000\t0\t1\t2\n"
                                     "Gid:\t10\t20\t30\t40\n"
                                     "Groups:\t10 1000 \n"
                                     "VmRSS:\t    8772 kB\n"
                                     "RssAnon:\t       8 kB\n"
                                     "VmLib:\t    2048 kB\n"
                                     "CapInh:\t0000000000000001\n"
                                     "CapPrm:\t0000000000000003\n"
                                     "CapEff:\t0000000000000002\n"
                                     "CapBnd:\t000001ffffffffff\n"
                                     "CapAmb:\t0000000000000000\n"
                                     "NoNewPrivs:\t1\n"
                                     "Seccomp:\t2\n"
                                     "Seccomp_filters:\t3\n"
                                     "Cpus_allowed_list:\t0-3,8\n"
                                     "voluntary_ctxt_switches:\t70\n"
                                     "nonvoluntary_ctxt_switches:\t5\n";

using test::must;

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

TEST_CASE("parse_process_stat reads how the scheduler treats it") {
    const auto line = [](std::string_view nice, std::string_view policy) {
        return std::format("5 (a) S 7 41 40 0 -1 0 1 2 3 4 250 150 99 98 20 {} 12 0 1 1000 25 "
                           "18446744073709551615 1 1 0 0 0 0 0 0 0 0 0 0 17 6 {} 0 0 0\n",
                           nice, policy);
    };
    CHECK(parse(line("-20", "0 0")).nice == -20);
    CHECK(parse(line("19", "0 3")).nice == 19);
    CHECK(parse(line("19", "0 3")).policy == 3);
    CHECK(parse(line("0", "99 1")).realtime_priority == 99);
    CHECK(parse(line("200", "0 0")).nice == 0); // not a nice value
    CHECK(parse(line("-", "0 0")).nice == 0);
}

TEST_CASE("parse_process_maps finds files with code, and memory that is writable and runs") {
    const auto maps = sources::parse_process_maps(
        "55d0-55d1 r--p 00000000 00:29 10                         /usr/bin/a\n"
        "55d1-55d2 r-xp 00001000 00:29 10                         /usr/bin/a\n"
        "7f10-7f11 r-xp 00001000 00:29 11                         /usr/lib/with blank.so\n"
        "7f11-7f12 r-xp 00002000 00:29 11                         /usr/lib/with blank.so\n"
        "7f12-7f13 rw-p 00001000 00:29 12                         /usr/lib/data.so\n"
        "7f13-7f14 r-xp 00001000 00:29 13                         /usr/lib/old.so (deleted)\n"
        "7f14-7f15 rwxp 00000000 00:00 0 \n"
        "7f15-7f16 rwxs 00000000 00:05 14                         /memfd:jit (deleted)\n"
        "7ffd-7ffe r-xp 00000000 00:00 0                          [vdso]\n"
        "7ffe-7fff r-xp\nbroken\n");
    CHECK(maps.writable_code == 2);
    CHECK(maps.code ==
          std::vector<sources::ProcessMaps::File>{{.path = "/usr/bin/a", .inode = 10},
                                                  {.path = "/usr/lib/with blank.so", .inode = 11}});
    CHECK(sources::parse_process_maps("").code.empty());
}

TEST_CASE("Cameras and microphones are told by their device files") {
    CHECK(sources::parse_camera("/dev/video2") == 2);
    CHECK_FALSE(sources::parse_camera("/dev/video").has_value());
    CHECK_FALSE(sources::parse_camera("/dev/media0").has_value());
    CHECK(sources::parse_microphone("/dev/snd/pcmC1D2c") == 258);
    CHECK_FALSE(sources::parse_microphone("/dev/snd/pcmC1D0p").has_value()); // plays
    CHECK_FALSE(sources::parse_microphone("/dev/snd/pcmC1c").has_value());
    CHECK_FALSE(sources::parse_microphone("/dev/snd/pcmC999D0c").has_value());
    CHECK(sources::parse_waited("5 2500000000 7\n") == 2.5);
    CHECK_FALSE(sources::parse_waited("5\n").has_value());
}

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
    CHECK(stat.group == 41);
    CHECK(stat.session == 40);
    CHECK(stat.terminal == 34816);
    CHECK(stat.processor == 6);
    CHECK(stat.minor_faults == 1);
    CHECK(stat.major_faults == 3);
    CHECK(stat.nice == 0);
    CHECK(stat.policy == 0);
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
    for (std::size_t length = 0; length < whole.find(" 6 0 0 0 0 0"); ++length) {
        CHECK_FALSE(parse_process_stat(std::string_view{whole}.substr(0, length)).has_value());
    }
}

TEST_CASE("parse_process_status finds what a process may do") {
    const auto status = must(sources::parse_process_status(kStatus));
    CHECK(status.pid == 42);
    CHECK(status.tracer == 77);
    CHECK(status.processors == "0-3,8");
    CHECK(status.yielded == 70);
    CHECK(status.preempted == 5);
    CHECK(status.rights == proto::ProcessRights{.uids = {1000, 0, 1, 2},
                                                .gids = {10, 20, 30, 40},
                                                .groups = {10, 1000},
                                                .cap_effective = 2,
                                                .cap_permitted = 3,
                                                .cap_inheritable = 1,
                                                .cap_bounding = 0x1ffffffffff,
                                                .cap_ambient = 0,
                                                .no_new_privs = true,
                                                .seccomp = proto::SeccompMode::Filter,
                                                .seccomp_filters = 3,
                                                .label = {},
                                                .namespaces = {},
                                                .uid_map = {},
                                                .gid_map = {}});
}

TEST_CASE("Missing rights are never taken for those of root") {
    CHECK_FALSE(sources::parse_process_status("").has_value());
    for (const std::string_view line : {"Uid:\t1000\t0\t1\t2\n", "CapEff:\t0000000000000002\n"}) {
        std::string text{kStatus};
        text.erase(text.find(line), line.size());
        CHECK_FALSE(sources::parse_process_status(text).has_value());
    }
    for (const std::string_view uids : {"1000", "1000 0 1", "1000 0 1 x", "1000 0 1 -2"}) {
        std::string text{kStatus};
        text.replace(text.find("1000\t0\t1\t2"), 10, uids);
        CHECK_FALSE(sources::parse_process_status(text).has_value());
    }
}

TEST_CASE("parse_id_map and parse_namespace read what the kernel writes") {
    using Map = std::vector<std::uint32_t>;
    CHECK(sources::parse_id_map("         0          0 4294967295\n").empty());
    CHECK(sources::parse_id_map(
              "         0       1000          1\n         1     524288      65536\n") ==
          Map{0, 1000, 1, 1, 524288, 65536});
    CHECK(sources::parse_id_map("0 1\n\nx y z\n5 6 7").size() == 3);
    CHECK(sources::parse_namespace("net:[4026531840]") == 4026531840);
    for (const std::string_view text :
         {"", "net", "net:[", "net:[]", "net:[12", "net:[99999999999]"}) {
        CHECK_FALSE(sources::parse_namespace(text).has_value());
    }
}

TEST_CASE("parse_cgroup finds the one hierarchy that systemd uses") {
    CHECK(sources::parse_cgroup("0::/user.slice/a b.scope\n") == "/user.slice/a b.scope");
    CHECK(sources::parse_cgroup("5:cpu:/old\n0::/new\n") == "/new");
    CHECK(sources::parse_cgroup("5:cpu:/old\n").empty());
    CHECK(sources::parse_cgroup("").empty());
}

TEST_CASE("parse_process_io needs both numbers") {
    CHECK(must(sources::parse_process_io("rchar: 9\nread_bytes: 4096\nwrite_bytes: 512\n"
                                         "cancelled_write_bytes: 7\n")) ==
          sources::ProcessTraffic{.read = 4096, .written = 512});
    for (const std::string_view text : {"", "read_bytes: 1\n", "read_bytes: 1\nwrite_bytes: -2\n",
                                        "read_bytes\nwrite_bytes: 1"}) {
        CHECK_FALSE(sources::parse_process_io(text).has_value());
    }
}

TEST_CASE("parse_open_kind tells open files apart") {
    using proto::OpenKind;
    const auto kind = sources::parse_open_kind;
    CHECK(kind("/etc/passwd") == OpenKind::File);
    CHECK(kind("/dev/shm/x") == OpenKind::File);
    CHECK(kind("/dev/null") == OpenKind::Device);
    CHECK(kind("socket:[4711]") == OpenKind::Socket);
    CHECK(kind("pipe:[4711]") == OpenKind::Pipe);
    CHECK(kind("anon_inode:[eventpoll]") == OpenKind::Poll);
    CHECK(kind("anon_inode:inotify") == OpenKind::Watch);
    CHECK(kind("/memfd:a b (deleted)") == OpenKind::Memory);
    for (const std::string_view other : {"", "net:[1]", "anon_inode:[new]", "socket", "etc/x"}) {
        CHECK(kind(other) == OpenKind::Other);
    }
    CHECK(sources::parse_link_inode("socket:[4711]") == 4711);
    CHECK(sources::parse_link_inode("pipe:[18446744073709551615]") == 18446744073709551615U);
    for (const std::string_view other :
         {"socket:[]", "socket:[1", "pipe:[-1]", "pipe:[1x]", "socket:[18446744073709551616]",
          "/socket:[1]", "net:[1]", "anon_inode:[eventfd]"}) {
        CHECK_FALSE(sources::parse_link_inode(other));
    }
    CHECK(sources::parse_memory_name("/memfd:a (deleted) (deleted)") == "a (deleted)");
    CHECK(sources::parse_memory_name("/memfd:").empty());
    CHECK(sources::parse_memory_name("/etc/passwd").empty());

    CHECK(sources::parse_input_device("/dev/input/event12") == 12);
    for (const std::string_view other :
         {"/dev/input/event", "/dev/input/mice", "/dev/input/event1x", "/dev/input/event-1",
          "/dev/input/event99999999999", "x/dev/input/event1"}) {
        CHECK_FALSE(sources::parse_input_device(other));
    }
    CHECK(sources::is_bpf_program("anon_inode:bpf-prog"));
    CHECK_FALSE(sources::is_bpf_program("anon_inode:bpf-map"));
    CHECK(sources::is_bpf_map("anon_inode:bpf-map"));
    using sources::KvmPart;
    CHECK(sources::parse_kvm_part("anon_inode:kvm-vm") == KvmPart::Machine);
    CHECK(sources::parse_kvm_part("anon_inode:kvm-vcpu:0") == KvmPart::Processor);
    CHECK(sources::parse_kvm_part("/dev/kvm") == KvmPart::None); // asking, not running
    CHECK(sources::parse_kvm_part("anon_inode:kvm-vm2") == KvmPart::None);
}

TEST_CASE("parse_bpf_program reads kind and ID from fdinfo, or nothing") {
    CHECK(sources::parse_bpf_program(
              "pos:\t0\nflags:\t02000002\nprog_type:\t8\nprog_jited:\t1\nprog_id:\t42\n") ==
          proto::HeldProgram{.id = 42, .kind = 8});
    for (const std::string_view other :
         {"", "prog_type:\t8\n", "prog_id:\t42\n", "prog_type:\tx\nprog_id:\t1\n",
          "prog_type:\t-1\nprog_id:\t1\n", "prog_type 8\nprog_id 1\n",
          "prog_type:\t8\nprog_id:\t4294967296\n"}) {
        CAPTURE(other);
        CHECK_FALSE(sources::parse_bpf_program(other));
    }
}

TEST_CASE("parse_gpu_client sums a GPU client's engines and memory") {
    const auto client = must(sources::parse_gpu_client(
        "drm-driver:\tamdgpu\ndrm-client-id:\t32\ndrm-pdev:\t0000:c4:00.0\n"
        "drm-total-vram:\t900 KiB\ndrm-resident-gtt:\t2 KiB\ndrm-resident-vram:\t1 MiB\n"
        "drm-memory-vram:\t1 MiB\ndrm-engine-gfx:\t1500000000 ns\n"
        "drm-engine-compute:\t500000000 ns\ndrm-engine-capacity-gfx:\t4\n"
        "drm-cycles-gfx:\t99\n"));
    CHECK(client.device == "0000:c4:00.0");
    CHECK(client.id == 32);
    CHECK(client.busy == 2.0);
    CHECK(client.memory == 2048 + 1024 * 1024); // resident only; drm-memory-* is the same again
    // An older kernel: drm-memory-* only, in bytes without a unit.
    const auto older =
        must(sources::parse_gpu_client("drm-client-id:\t1\ndrm-memory-vram:\t4096\n"));
    CHECK(older.memory == 4096);
    CHECK(older.busy == 0);
    for (const std::string_view other :
         {"", "drm-pdev:\t0000:c4:00.0\n", "drm-client-id:\tx\n", "drm-client-id:\t-1\n"}) {
        CAPTURE(other);
        CHECK_FALSE(sources::parse_gpu_client(other));
    }
    const auto odd = must(sources::parse_gpu_client(
        "drm-client-id:\t1\ndrm-engine-gfx:\t5 ms\ndrm-resident-vram:\t3 GiB\n"
        "drm-engine-x:\t18446744073709551615 ns\n"));
    CHECK(odd.memory == 0); // an unknown unit counts nothing rather than something wrong
    CHECK(odd.busy > 1e10);
    CHECK(sources::is_gpu_device("/dev/dri/renderD128"));
    CHECK_FALSE(sources::is_gpu_device("/dev/drix"));
}

TEST_CASE("ProcessSource reads what a process has done and has open, until it stops") {
    const test::FakeSystem system;
    system.write("proc/42/stat", stat_line(42, "worker"));
    system.write("proc/42/status", kStatus);
    system.write("proc/42/io", "read_bytes: 4096\nwrite_bytes: 512\n");
    system.write("proc/42/oom_score", "667\n");
    system.write("proc/42/task/42/comm", "worker\n");
    system.link("proc/42/fd/0", "/dev/null");
    system.link("proc/42/fd/1", "socket:[2]");
    system.link("proc/42/fd/2", "socket:[1]");
    system.link("proc/42/fd/3", "pipe:[9]");
    system.link("proc/42/fd/4", "pipe:[9]"); // both ends
    system.link("proc/42/fd/5", "/dev/input/event3");
    system.link("proc/42/fd/6", "/dev/input/event3");
    system.link("proc/42/fd/7", "/dev/input/event1");
    system.link("proc/42/fd/8", "anon_inode:bpf-prog");
    system.write("proc/42/fdinfo/8", "pos:\t0\nprog_type:\t8\nprog_id:\t17\n");
    system.link("proc/42/fd/9", "anon_inode:bpf-prog"); // the same program again
    system.write("proc/42/fdinfo/9", "pos:\t0\nprog_type:\t8\nprog_id:\t17\n");
    system.link("proc/42/fd/10", "anon_inode:bpf-prog"); // gone before its fdinfo was read
    system.link("proc/42/fd/11", "anon_inode:bpf-map");
    const std::string client = "drm-pdev:\t0000:c4:00.0\ndrm-client-id:\t5\n"
                               "drm-resident-vram:\t1024 KiB\ndrm-engine-gfx:\t2500000000 ns\n";
    system.link("proc/42/fd/12", "/dev/dri/card1");
    system.write("proc/42/fdinfo/12", client);
    system.link("proc/42/fd/13", "/dev/dri/renderD128"); // the same client, through the other door
    system.write("proc/42/fdinfo/13", client);
    system.link("proc/42/fd/14", "/dev/dri/renderD128");
    system.write("proc/42/fdinfo/14",
                 "drm-pdev:\t0000:c4:00.0\ndrm-client-id:\t6\n"
                 "drm-resident-gtt:\t1 MiB\ndrm-engine-compute:\t500000000 ns\n");
    const auto root = system.root();
    sources::ProcessSource source{root};

    const auto activity = must(find(must(source.read()), 42).activity);
    CHECK(activity.read == 4096);
    CHECK(activity.written == 512);
    CHECK(activity.yielded == 70);
    CHECK(activity.preempted == 5);
    CHECK(activity.oom_score == 667);
    CHECK(activity.processor == 6);
    CHECK(activity.thread_names == std::string{"worker\0", 7});
    const auto count = [&](proto::OpenKind kind) {
        return activity.open.at(static_cast<std::size_t>(kind));
    };
    CHECK(count(proto::OpenKind::Device) == 7);
    CHECK(count(proto::OpenKind::Socket) == 2);
    CHECK(count(proto::OpenKind::Pipe) == 2);
    CHECK(count(proto::OpenKind::File) == 0);
    CHECK(activity.sockets == std::vector<std::uint64_t>{1, 2});
    CHECK(activity.pipes == std::vector<std::uint64_t>{9});
    CHECK(activity.inputs == std::vector<std::uint32_t>{1, 3});
    CHECK(activity.bpf_programs == std::vector<proto::HeldProgram>{{.id = 17, .kind = 8}});
    CHECK(activity.bpf_maps == 1);
    CHECK(activity.gpu_time == 3.0);
    CHECK(activity.gpu_memory == 2 * 1024 * 1024);

    // It does nothing more. One more look says so, and then there is nothing new to say.
    int looks = 0;
    for (int i = 0; i < 100; ++i) {
        looks += find(must(source.read()), 42).activity.has_value() ? 1 : 0;
    }
    CHECK(looks == 1);
}

TEST_CASE("What the kernel hides about a process is unknown, not zero") {
    const test::FakeSystem system;
    system.write("proc/42/stat", stat_line(42, "guarded"));
    system.write("proc/42/status", kStatus);
    const auto root = system.root();
    sources::ProcessSource source{root};
    const auto activity = must(find(must(source.read()), 42).activity);
    CHECK_FALSE(activity.read.has_value());
    CHECK_FALSE(activity.written.has_value());
    CHECK(activity.open.empty());
}

TEST_CASE("ProcessSource reads the rights of a process, and who watches it") {
    const test::FakeSystem system;
    system.write("proc/42/stat", stat_line(42, "guarded"));
    system.write("proc/42/status", kStatus);
    system.write("proc/42/attr/current", std::string{"a_u:a_r:guarded_t:s0\0", 21});
    system.write("proc/42/uid_map", "0 1000 1\n");
    system.write("proc/42/cgroup", "0::/a.slice/b.service\n");
    system.write("proc/42/gid_map", "0 0 4294967295\n");
    const std::array names{"cgroup", "ipc", "mnt", "net", "pid", "time", "user", "uts"};
    for (std::size_t i = 0; i < names.size(); ++i) {
        system.link(std::format("proc/42/ns/{}", names.at(i)), std::format("x:[{}]", i + 1));
    }
    // Its debugger is a thread of process 70. /proc doesn't list it, but it is there.
    system.write("proc/77/status",
                 "Tgid:\t70\n" + std::string{kStatus}.substr(kStatus.find("Uid:\t1")));
    const auto root = system.root();
    sources::ProcessSource source{root};

    auto guarded = find(must(source.read()), 42);
    CHECK(guarded.tracer_pid == 70);
    CHECK(must(guarded.info).cgroup == "/a.slice/b.service");
    auto rights = must(must(guarded.info).rights);
    CHECK(rights.uids[1] == 0);
    CHECK(rights.label == "a_u:a_r:guarded_t:s0");
    CHECK(rights.namespaces == std::vector<std::uint32_t>{1, 2, 3, 4, 5, 6, 7, 8});
    CHECK(rights.uid_map == std::vector<std::uint32_t>{0, 1000, 1});
    CHECK(rights.gid_map.empty());

    // All or none: a list with holes would be about other namespaces.
    std::filesystem::remove(system.path("proc/42/ns/net"));
    sources::ProcessSource again{root};
    guarded = find(must(again.read()), 42);
    CHECK(must(must(guarded.info).rights).namespaces.empty());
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
                                                .root = "/",
                                                .group = 41,
                                                .session = 40,
                                                .terminal = 34816});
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

    // It has done nothing for a while, so it may take four passes until somebody looks.
    const auto look = [&] {
        for (int i = 0; i < 4; ++i) {
            const auto seen = find(must(source.read()), 42);
            if (seen.info) {
                return seen;
            }
        }
        return model::ProcessSighting{};
    };
    SECTION("it runs another program, so it has another name") {
        system.write("proc/42/stat", stat_line(42, "ls"));
        CHECK(must(look().info).name == "ls");
    }
    SECTION("it is another process with the same PID") {
        std::filesystem::resize_file(system.path("proc/42/stat"),
                                     0); // what is open answers no more
        std::filesystem::rename(system.path("proc/42"), system.path("ended"));
        system.write("proc/42/stat", stat_line(42, "bash", 501));
        const auto other = look();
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

TEST_CASE("ProcessSource looks less often at those that sleep, and notices when they wake up") {
    const test::FakeSystem system;
    const auto use = [&](int ticks) {
        auto line = stat_line(42, "bash");
        system.write("proc/42/stat",
                     line.replace(line.find(" 250 "), 5, std::format(" {} ", ticks)));
    };
    const auto root = system.root();
    sources::ProcessSource source{root};
    const auto used = [&] { return find(must(source.read()), 42).usage.user; };
    // Nobody who is busy is ever missed, however little it does.
    use(100);
    double before = used();
    for (int ticks = 101; ticks < 130; ++ticks) {
        use(ticks);
        const double now = used();
        CHECK(now > before);
        before = now;
    }
    for (int i = 0; i < 20; ++i) {
        CHECK(used() == before); // asleep, but always there
    }
    use(200);
    int passes = 1;
    while (used() == before && passes < 10) {
        ++passes;
    }
    CHECK(passes <= 4);
    use(201);
    CHECK(used() > 200.0 / static_cast<double>(::sysconf(_SC_CLK_TCK))); // and awake again
}

TEST_CASE("ProcessSource looks at some processes between two passes") {
    const test::FakeSystem system;
    system.write("proc/42/stat", stat_line(42, "bash"));
    system.write("proc/43/stat", stat_line(43, "cat"));
    const auto root = system.root();
    sources::ProcessSource source{root};
    for (int i = 0; i < 20; ++i) {
        (void)must(source.read());
    }
    CHECK(source.knows(42));
    CHECK_FALSE(source.knows(44));

    // One starts another program of the same name, one ends and one is new.
    source.renew(42);
    source.renew(99); // never heard of
    std::filesystem::resize_file(system.path("proc/43/stat"), 0);
    std::filesystem::remove_all(system.path("proc/43"));
    system.write("proc/44/stat", stat_line(44, "ls"));
    const std::vector<std::uint32_t> pids{42, 43, 44};
    const auto look = must(source.look(pids));
    CHECK(look.partial);
    CHECK(look.processes.size() == 2);
    CHECK(find(look, 42).info.has_value());
    CHECK(find(look, 44).info.has_value());
    CHECK(look.gone == std::vector<std::uint32_t>{43});
    CHECK_FALSE(source.knows(43));
    CHECK(source.knows(44));
    CHECK(must(source.read()).processes.size() == 2);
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

TEST_CASE("ProcessSource recognizes memory that this process could share") {
    const common::UniqueFd memory{::memfd_create("a test", MFD_CLOEXEC)};
    REQUIRE(memory);
    REQUIRE(::ftruncate(memory.get(), 8192) == 0);
    const common::UniqueFd again{::fcntl(memory.get(), F_DUPFD_CLOEXEC, 0)};
    const sources::SystemRoot root;
    sources::ProcessSource source{root};
    const auto self = find(must(source.read()), static_cast<std::uint32_t>(::getpid()));
    const auto files = must(self.activity).memory;
    CHECK(std::ranges::count(files, "a test", &proto::MemoryFile::name) == 1); // once, not twice
    CHECK(std::ranges::find(files, "a test", &proto::MemoryFile::name)->size == 8192);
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
    const auto rights = must(info.rights);
    CHECK(rights.uids == std::array{::getuid(), ::geteuid(), ::geteuid(), ::geteuid()});
    CHECK(rights.namespaces.size() == proto::kNamespaceKinds);
    CHECK(info.command == (dir / "nap").string() + std::string{"\0001000\0", 6});
    CHECK(info.cwd == std::filesystem::current_path());
    CHECK(info.flags == proto::ProcessFlags{});
    CHECK_FALSE(info.processors.empty());
    CHECK(must(nap.activity).open.size() == static_cast<std::size_t>(proto::OpenKind::MAX) + 1);
    CHECK(must(nap.activity).read.has_value());
    CHECK(must(nap.activity).minor_faults > 0);
    CHECK(must(nap.activity).own_memory > 0);
    CHECK(must(nap.activity).library_code > 0);
    // At least the C library, which is a file like any other here. Not the program itself.
    const auto code = must(nap.code);
    CHECK_FALSE(code.libraries.empty());
    CHECK_FALSE(std::ranges::contains(code.libraries, file->key));
    CHECK(code.writable == 0);

    std::filesystem::remove(dir / "nap");
    sources::ProcessSource fresh{root};
    const auto deleted = must(find(must(fresh.read()), child.pid()).info);
    CHECK(deleted.flags == proto::ProcessFlags::ProgramDeleted);
    CHECK(deleted.exe == (dir / "nap").string());
}
