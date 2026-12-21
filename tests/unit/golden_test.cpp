#include <procpolis/common/files.hpp>
#include <procpolis/model/world.hpp>
#include <procpolis/record/reader.hpp>
#include <procpolis/record/replay.hpp>
#include <procpolis/record/snapshot.hpp>

#include "rights.hpp"

#include <catch2/catch_test_macros.hpp>
#include <catch2/generators/catch_generators.hpp>

#include <cstdint>
#include <filesystem>
#include <format>
#include <fstream>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

// tests/fixtures/small.ppr is a recording of a made-up world, small.txt its final state. facts.ppr
// and processes.ppr with their texts are the same for facts and for processes, and lives.ppr for
// what came later: rights, sessions, control groups and activities. storm.ppr has programs that
// start and processes that end, network.ppr sockets and pipes. The web app reads the same files
// (web/src/store/recording.test.ts), so both sides have to agree.
//
// When the schema grows, do NOT generate a recording again: the old ones prove that older
// recordings stay readable. Only the texts change then, through `just golden-update`.

namespace model = procpolis::model;
namespace proto = procpolis::proto;
namespace record = procpolis::record;

namespace {

std::filesystem::path fixture(std::string_view name) {
    return std::filesystem::path{PROCPOLIS_FIXTURES} / name;
}

/// Records a world by hand, so that the test decides where keyframes and gaps are.
class Studio {
public:
    explicit Studio(const std::filesystem::path& path) : out_{path, std::ios::binary} {
        write(proto::encode_hello());
    }

    model::World& world() { return world_; }

    void keyframe() {
        for (const auto& chunk : proto::encode_keyframe(tick_, world_.snapshot())) {
            write(chunk);
        }
    }
    void live() { write(proto::encode_delta(++tick_, world_.take_delta())); }
    /// A frame that the recorder missed.
    void lose() {
        ++tick_;
        (void)world_.take_delta();
    }

private:
    void write(const proto::Bytes& bytes) {
        for (const auto byte : bytes) {
            out_.put(static_cast<char>(byte));
        }
    }

    std::ofstream out_;
    model::World world_;
    std::uint64_t tick_{0};
};

constexpr double kNoon = 1'765'800'000; // 2025-12-15 12:00 UTC

model::FileKey key(std::uint64_t ino) {
    return {.dev = 1, .ino = ino};
}

model::Entry entry(std::string name, std::uint64_t ino, proto::FsMeta meta) {
    meta.inode = static_cast<double>(ino);
    return {.name = std::move(name), .key = key(ino), .meta = std::move(meta)};
}

model::Entry dir(std::string name, std::uint64_t ino) {
    return entry(std::move(name), ino,
                 {.kind = proto::EntityKind::Dir,
                  .mode = 040755,
                  .uid = 1000,
                  .gid = 1000,
                  .links = 2,
                  .size = 40,
                  .mtime = kNoon});
}

model::Entry file(std::string name, std::uint64_t ino, double size, double mtime = kNoon) {
    return entry(std::move(name), ino,
                 {.kind = proto::EntityKind::File,
                  .mode = 0100644,
                  .uid = 1000,
                  .gid = 1000,
                  .links = 1,
                  .size = size,
                  .allocated = size,
                  .mtime = mtime});
}

model::Sighting found(std::uint64_t in, model::Entry entry) {
    return {.dir = key(in), .entry = std::move(entry)};
}

model::Sighting gone(std::uint64_t in, std::string name) {
    return {
        .dir = key(in), .entry = {.name = std::move(name), .key = {}, .meta = {}}, .gone = true};
}

proto::MountEntry mount(std::uint32_t id, std::string point, double free) {
    return {.id = id,
            .parent = 1,
            .point = std::move(point),
            .root = "/",
            .fs_type = "btrfs",
            .source = "/dev/demo",
            .options = "rw,nosuid",
            .read_only = false,
            .total = 1e12,
            .free = free,
            .available = free / 2,
            .fs_read_only = false};
}

void see(model::World& world, std::vector<model::Sighting> sightings) {
    model::Batch batch;
    batch.sightings = std::move(sightings);
    world.apply(std::move(batch));
}

void record_small_world(const std::filesystem::path& path) {
    Studio studio{path};
    model::World& world = studio.world();
    model::Batch first;
    first.roots = {dir("/demo", 1), dir("/demo-shm", 2)};
    first.mounts = {mount(7, "/demo", 5e11), mount(8, "/demo-shm", 1e9)};
    first.coverage = {.scanning = true, .unwatched = 0};
    world.apply(std::move(first));
    see(world,
        {found(1, dir("src", 3)), found(1, dir("old", 4)), found(3, file("main.cpp", 10, 4096)),
         found(4, file("gone.txt", 11, 1)), found(4, file("kept.txt", 12, 2))});
    (void)world.take_delta();
    studio.keyframe();

    // Names that are no text. What a decoder makes of them differs easily between implementations.
    see(world, {found(3, file("stra\xc3\x9f"
                              "e \xe2\x98\x83 \xf0\x9f\x8f\x99",
                              20, 1)),
                found(3, file("\xff\xfe", 21, 1)), found(3, file("cut \xe2\x98", 22, 1)),
                found(3, file("overlong \xc0\x80", 23, 1)),
                found(3, file("surrogate \xed\xa0\x80", 24, 1)),
                found(3, file("line\nbreak \"quoted\" back\\slash\x1b[31m", 25, 1)),
                found(3, file("\xe2\x80\xaetxt.exe", 26, 1))}); // right-to-left override
    studio.live();

    // Numbers at the edge.
    auto sparse = file("sparse", 30, 9007199254740991); // the largest exact integer in a double
    sparse.meta.allocated = 0;
    auto link = file("link", 33, 7);
    link.meta.mode = 0120777;
    link.meta.target = "../no\xffwhere";
    link.meta.attrs = proto::FsAttrs::BrokenLink;
    auto tool = file("tool", 34, 100);
    tool.meta.mode = 0104755;
    tool.meta.attrs = proto::FsAttrs::Immutable | proto::FsAttrs::AppendOnly;
    tool.meta.capabilities = {.permitted = 1ULL << 40U | 1ULL << 13U,
                              .inheritable = 1ULL << 63U,
                              .root_uid = 100'000,
                              .effective = true};
    auto second_tool = tool;
    second_tool.name = "tool 2";
    second_tool.key = key(35);
    see(world, {found(1, std::move(sparse)), found(1, file("before 1970", 31, 5, -86400.5)),
                found(1, file("precise", 32, 5, kNoon + 0.123456789)), found(1, std::move(link)),
                found(1, std::move(tool)), found(1, std::move(second_tool))});
    studio.live();

    // A move, and a folder that disappears with what is in it.
    see(world, {gone(4, "kept.txt"), found(3, file("moved.txt", 12, 2)), gone(1, "old")});
    studio.live();
    studio.keyframe(); // due: it has to agree with everything above

    // New entities, where the browser reuses the rows of deleted ones.
    see(world, {found(3, file("reused 1", 40, 11)), found(3, file("reused 2", 41, 12)),
                found(3, file("reused 3", 42, 13))});
    model::Batch finished;
    finished.coverage = {.scanning = false, .unwatched = 2};
    finished.mounts = {mount(7, "/demo", 4e11)};
    world.apply(std::move(finished));
    studio.live();

    // A gap: the recorder fell behind, so what happened here is only in the next keyframe.
    see(world, {gone(3, "reused 1"), found(3, file("missed", 43, 14))});
    studio.lose();
    see(world, {found(3, file("main.cpp", 10, 8192, kNoon + 60))});
    studio.lose();
    studio.keyframe();

    auto plain = file("tool", 34, 101); // the same inode without any of its special rights
    see(world, {found(1, std::move(plain)), found(2, file("sem.demo", 50, 32))});
    studio.live();
}

proto::FactEntry number(std::string item, std::string key, double value, proto::FactUnit unit = {},
                        bool counter = false) {
    return {.item = std::move(item),
            .key = std::move(key),
            .number = value,
            .text = {},
            .unit = unit,
            .counter = counter};
}

proto::FactEntry text(std::string item, std::string key, std::string value) {
    return {.item = std::move(item), .key = std::move(key), .text = std::move(value)};
}

void record_small_facts(const std::filesystem::path& path) {
    Studio studio{path};
    const auto report = [&](std::vector<proto::Facts> facts) {
        model::Batch batch;
        batch.facts = std::move(facts);
        studio.world().apply(std::move(batch));
    };
    studio.keyframe(); // before the first facts
    report(
        {{.name = "cpu",
          .read_ns = 18'000'000'000'000'000'001U, // more than a double can tell apart
          .entries = {number("cpu0", "idle", 1234.56, proto::FactUnit::Seconds, true),
                      number("cpu0", "frequency", 3.2e9, proto::FactUnit::Hertz),
                      number("cpu1", "idle", 9007199254740991, proto::FactUnit::Seconds, true)}},
         {.name = "power",
          .read_ns = 5,
          .entries = {text("AC", "type", "Mains"), text("BAT \xff\xfe", "status", "Not\ncharging"),
                      number("BAT \xff\xfe", "draw", -7.25, proto::FactUnit::Watts)}},
         {.name = "kernel", .read_ns = 6, .entries = {text("", "cmdline", "quiet \xe2\x98\x83")}}});
    studio.live();
    // A thing that is gone, and a group in which nothing is left.
    report({{.name = "power", .read_ns = 7, .entries = {text("AC", "type", "")}},
            {.name = "kernel", .read_ns = 8, .entries = {}}});
    studio.live();
    studio.keyframe(); // due: it has to agree with everything above
    report({{.name = "sensors",
             .read_ns = 9,
             .entries = {number("nvme \xff\xfe", "", 38.85, proto::FactUnit::Celsius),
                         number("nvme \xff\xfe", "below zero", -7.25),
                         text("\xe2\x98\x83", "line\nbreak", "\x1b[31m cut \xe2\x98")}}});
    studio.live();
}

model::ProcessSighting process(std::uint32_t pid, std::uint32_t parent, double started,
                               proto::Usage usage, std::optional<proto::ProcessInfo> info = {},
                               std::optional<model::FileKey> program = {}) {
    return {.pid = pid,
            .started = started,
            .parent_pid = parent,
            .usage = usage,
            .info = std::move(info),
            .program = program};
}

void record_small_processes(const std::filesystem::path& path) {
    Studio studio{path};
    model::World& world = studio.world();
    const auto pass = [&](std::uint64_t read_ns, std::vector<model::ProcessSighting> processes) {
        model::Batch batch;
        batch.processes = {.read_ns = read_ns, .processes = std::move(processes)};
        world.apply(std::move(batch));
    };
    const auto usage = [](double user, double system, double memory, std::uint32_t threads = 1,
                          char state = 'S') {
        return proto::Usage{
            .user = user, .system = system, .memory = memory, .threads = threads, .state = state};
    };
    model::Batch files;
    files.roots = {dir("/demo", 1)};
    files.sightings = {found(1, file("shell", 10, 4096)), found(1, file("worker", 11, 8192))};
    world.apply(std::move(files));
    (void)world.take_delta();
    studio.keyframe(); // nobody has looked for processes yet

    const auto init =
        process(1, 0, 0.01, usage(3.5, 1.25, 12'000'000),
                proto::ProcessInfo{.flags = proto::ProcessFlags::Hidden, .name = "init"});
    const auto shell = process(100, 1, 12.5, usage(0.5, 0.25, 5'000'000),
                               proto::ProcessInfo{.name = "shell",
                                                  .command = std::string{"/demo/shell\0-l\0", 15},
                                                  .exe = "/demo/shell",
                                                  .cwd = "/home/\xff\xfe",
                                                  .root = "/"},
                               key(10));
    const auto kernel = process(2, 0, 0.01, usage(0, 18'000'000.37, 0, 1, 'I'),
                                proto::ProcessInfo{.flags = proto::ProcessFlags::KernelThread,
                                                   .name = "kworker/0:1-events"});
    // A name that is no text, and a program that doesn't exist any more.
    const auto odd = process(101, 100, 20.75, usage(0, 0, 9007199254740991, 4'000'000, 'R'),
                             proto::ProcessInfo{.flags = proto::ProcessFlags::ProgramDeleted,
                                                .name = ") R 1\n\xe2\x98",
                                                .command = std::string{"\0\0a b\0", 6},
                                                .exe = "/demo/\xe2\x80\xaegone",
                                                .cwd = "/",
                                                .root = "/box"},
                             key(99));
    auto stays = odd;
    stays.pid = 102;
    pass(18'000'000'000'000'000'001U, {init, shell, kernel, odd, stays});
    studio.live();

    // Only what is used changes, and one starts another program.
    auto busy = shell;
    busy.info.reset();
    busy.usage = usage(0.75, 0.5, 6'000'000, 2, 'R');
    const auto other = process(101, 100, 20.75, usage(0.01, 0, 1'000'000),
                               proto::ProcessInfo{.name = "worker",
                                                  .command = std::string{"worker\0", 7},
                                                  .exe = "/demo/worker",
                                                  .cwd = "/",
                                                  .root = "/"},
                               key(11));
    pass(18'000'000'000'500'000'001U, {init, busy, kernel, other, stays});
    studio.live();
    studio.keyframe(); // due: it has to agree with everything above

    // The shell ends, its child gets another parent, and its PID is used again at once.
    auto adopted = other;
    adopted.info.reset();
    adopted.parent_pid = 1;
    adopted.usage.state = 'Z';
    const auto second =
        process(100, 101, 99.99, usage(0, 0, 1),
                proto::ProcessInfo{.name = "second", .exe = "/demo/shell"}, key(10));
    pass(18'000'000'001'000'000'001U, {init, kernel, adopted, second, stays});
    studio.live();
    // A file that someone runs is deleted, and nobody has looked at the processes since.
    see(world, {gone(1, "worker")});
    studio.live();
}

void record_small_lives(const std::filesystem::path& path) {
    Studio studio{path};
    const auto pass = [&](std::uint64_t read_ns, std::vector<model::ProcessSighting> processes) {
        model::Batch batch;
        batch.processes = {.read_ns = read_ns, .processes = std::move(processes)};
        studio.world().apply(std::move(batch));
    };
    auto guarded = process(40, 0, 1.5, {.threads = 2, .state = 'S'},
                           proto::ProcessInfo{.name = "guarded",
                                              .rights = procpolis::test::some_rights(),
                                              .cgroup = "/a.slice/b\\x2d\xff.service",
                                              .group = 41,
                                              .session = 40,
                                              .terminal = 34816,
                                              .processors = "0-3,8"});
    guarded.tracer_pid = 50;
    guarded.activity = proto::ProcessActivity{
        .read = 0,
        .written = 9'007'199'254'740'991,
        .yielded = 70,
        .preempted = 5,
        .oom_score = 1334,
        .processor = 3,
        .open = {1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 2, 1},
        .memory = {{.inode = 0xffff'ffff'ffff'ffff, .size = 4096, .name = "\xe2\x98\x83"},
                   {.inode = 7, .size = 0, .name = ""}},
        .thread_names = std::string{"guarded\0\x1b[31m\xff\0", 15}};
    auto hidden =
        process(50, 40, 2, {.threads = 1, .state = 'R'},
                proto::ProcessInfo{.flags = proto::ProcessFlags::Hidden, .name = "hidden"});
    hidden.activity = proto::ProcessActivity{.oom_score = 0}; // neither disks nor open files
    pass(1'000, {guarded, hidden});
    studio.keyframe();
    studio.live();

    // Only one of them was looked at again.
    auto later = guarded;
    later.info.reset();
    later.activity->yielded = 71;
    later.activity->memory.pop_back();
    hidden.info.reset();
    hidden.activity.reset();
    pass(18'000'000'000'000'000'001U, {later, hidden});
    studio.live();
    studio.keyframe();
    auto brief =
        process(60, 40, 9, {.threads = 1, .state = 'S'}, proto::ProcessInfo{.name = "brief"});
    brief.activity = proto::ProcessActivity{.processor = 1};
    later.activity.reset();
    pass(18'000'000'000'500'000'001U, {later, hidden, brief});
    studio.live();
    pass(18'000'000'001'000'000'001U, {later, hidden}); // and its activity goes with it
    studio.live();
}

void record_small_storm(const std::filesystem::path& path) {
    Studio studio{path};
    model::Batch scan;
    scan.roots = {dir("/usr", 1)};
    scan.sightings = {{.dir = key(1), .entry = entry("cc", 2, {.kind = proto::EntityKind::File})}};
    const auto make =
        process(10, 0, 1, {.threads = 1, .state = 'S'}, proto::ProcessInfo{.name = "make"});
    scan.processes = {.read_ns = 1'000, .processes = {make}};
    studio.world().apply(std::move(scan));
    studio.keyframe();
    studio.live();

    // One lives long enough to be looked at, the others don't. One isn't in the city.
    model::Batch begin;
    begin.pulses = {
        .starts = {{.program = key(2), .path = "/usr/cc", .parent_pid = 10},
                   {.program = key(2), .path = "/usr/cc", .parent_pid = 11},
                   {.program = {}, .path = "./a\xff", .parent_pid = 10}},
        .exits = {{.program = {}, .path = "./a\xff", .pid = 12, .status = 11, .lasted = 0.125}}};
    auto compiler =
        process(11, 10, 2, {.threads = 1, .state = 'R'}, proto::ProcessInfo{.name = "cc"});
    compiler.program = key(2);
    begin.processes = {.read_ns = 2'000, .processes = {compiler}, .partial = true};
    studio.world().apply(std::move(begin));
    studio.live();
    studio.keyframe(); // in which nothing happens

    model::Batch end;
    end.pulses = {
        .starts = {},
        .exits =
            {{.program = key(2), .path = "/usr/cc", .pid = 11, .status = 1 << 8, .lasted = 2.5}},
        .lost = 7};
    end.processes = {.read_ns = 3'000, .processes = {}, .partial = true, .gone = {11}};
    studio.world().apply(std::move(end));
    studio.live();
}

void record_small_audit(const std::filesystem::path& path) {
    Studio studio{path};
    model::Batch scan;
    scan.roots = {dir("/usr", 1)};
    scan.processes = {.read_ns = 1'000,
                      .processes = {process(20, 0, 1, {.threads = 1, .state = 'S'},
                                            proto::ProcessInfo{.name = "cat"})}};
    studio.world().apply(std::move(scan));
    studio.keyframe();
    studio.live();

    // The kernel refuses a process in the city; the message bus notes what it would refuse
    // someone who isn't.
    model::Batch refused;
    refused.facts = {
        proto::Facts{.name = "audit",
                     .read_ns = 2'000,
                     .entries = {{.item = "", .key = "watched", .number = 1.0, .text = ""},
                                 {.item = "AVC",
                                  .key = "records",
                                  .number = 1.0,
                                  .text = "",
                                  .unit = proto::FactUnit::None,
                                  .counter = true},
                                 {.item = "USER_AVC",
                                  .key = "records",
                                  .number = 1.0,
                                  .text = "",
                                  .unit = proto::FactUnit::None,
                                  .counter = true}}}};
    refused.pulses.denials = {{.pid = 20,
                               .command = "cat",
                               .permissions = "read open",
                               .target_class = "file",
                               .source = "system_u:system_r:test_t:s0",
                               .target = "system_u:object_r:shadow_t:s0",
                               .name = "/etc/shadow"},
                              {.pid = 999,
                               .command = "",
                               .permissions = "send_msg",
                               .target_class = "dbus",
                               .source = "system_u:system_r:a\xff_t:s0",
                               .target = "system_u:system_r:other_t:s0",
                               .name = "",
                               .permissive = true,
                               .from_program = true}};
    studio.world().apply(std::move(refused));
    studio.live();
    studio.keyframe(); // in which nothing happens
    studio.live();
}

void record_small_held(const std::filesystem::path& path) {
    Studio studio{path};
    model::Batch scan;
    scan.roots = {dir("/usr", 1)};
    auto shell =
        process(30, 0, 1, {.threads = 1, .state = 'S'}, proto::ProcessInfo{.name = "shell"});
    shell.activity =
        proto::ProcessActivity{.inputs = {3, 4},
                               .bpf_programs = {{.id = 7, .kind = 8}, {.id = 9, .kind = 29}},
                               .bpf_maps = 2};
    scan.processes = {.read_ns = 1'000, .processes = {shell}};
    const auto device = [](std::string item, std::string key, std::string text) {
        return proto::FactEntry{
            .item = std::move(item), .key = std::move(key), .number = 0, .text = std::move(text)};
    };
    scan.facts = {proto::Facts{.name = "input devices",
                               .read_ns = 1'000,
                               .entries = {device("event3", "name", "A keyboard"),
                                           device("event3", "kind", "keyboard"),
                                           device("event4", "name", "A \xff mouse")}}};
    studio.world().apply(std::move(scan));
    studio.keyframe();
    studio.live();

    // It lets go of the keyboard and one program.
    shell.activity = proto::ProcessActivity{.inputs = {4}, .bpf_programs = {{.id = 9, .kind = 29}}};
    model::Batch later;
    later.processes = {.read_ns = 2'000, .processes = {shell}};
    studio.world().apply(std::move(later));
    studio.live();
    studio.keyframe();
    studio.live();
}

void record_small_compounds(const std::filesystem::path& path) {
    Studio studio{path};
    model::Batch scan;
    scan.roots = {dir("/usr", 1)};
    const auto in = [](std::uint32_t pid, std::string name, std::string cgroup) {
        auto seen =
            process(pid, 1, 2.5, {.threads = 1, .state = 'S'},
                    proto::ProcessInfo{.name = std::move(name), .cgroup = std::move(cgroup)});
        return seen;
    };
    auto shell = in(40, "bash", "/user.slice/libpod-ab12.scope/container");
    auto notes = in(41, "notes", "/user.slice/app.slice/app-flatpak-org.example.Notes-7.scope");
    auto machine = in(42, "qemu-system-x86_64", "/machine.slice/machine-qemu\\x2d1\\x2ddemo.scope");
    machine.activity = proto::ProcessActivity{.virtual_machines = 1, .virtual_processors = 4};
    scan.processes = {.read_ns = 1'000, .processes = {shell, notes, machine}};
    const auto text = [](std::string item, std::string key, std::string value) {
        return proto::FactEntry{
            .item = std::move(item), .key = std::move(key), .number = 0, .text = std::move(value)};
    };
    scan.facts = {
        proto::Facts{.name = "containers",
                     .read_ns = 1'000,
                     .entries = {text("ab12", "name", "dev"), text("ab12", "kind", "distrobox"),
                                 text("ab12", "privileged", "yes"),
                                 text("ab12", "network", "the host's"),
                                 text("ab12", "host folders", "/ \xe2\x86\x92 /run/host/\n")}},
        proto::Facts{
            .name = "flatpak apps",
            .read_ns = 1'000,
            .entries = {text("org.example.Notes", "files", "home, xdg-download"),
                        text("org.example.Notes", "session bus", "org.freedesktop.Flatpak")}}};
    studio.world().apply(std::move(scan));
    studio.keyframe();
    studio.live();

    // The machine gets two more processors.
    machine.activity = proto::ProcessActivity{.virtual_machines = 1, .virtual_processors = 6};
    model::Batch later;
    later.processes = {.read_ns = 2'000, .processes = {shell, notes, machine}};
    studio.world().apply(std::move(later));
    studio.live();
    studio.keyframe();
    studio.live();
}

void record_small_labels(const std::filesystem::path& path) {
    Studio studio{path};
    model::World& world = studio.world();
    const auto bin = proto::Label::of("system_u:object_r:bin_t:s0");
    const auto exec = proto::Label::of("system_u:object_r:sshd_exec_t:s0");
    const auto container = proto::Label::of("system_u:object_r:container_file_t:s0:c1,c2");
    using Entry = proto::Acl::Entry;
    const std::vector<Entry> shared{{.tag = proto::AclTag::UserObj, .permissions = 6, .id = 0},
                                    {.tag = proto::AclTag::User, .permissions = 4, .id = 1001},
                                    {.tag = proto::AclTag::GroupObj, .permissions = 4, .id = 0},
                                    {.tag = proto::AclTag::Group, .permissions = 6, .id = 10},
                                    {.tag = proto::AclTag::Mask, .permissions = 6, .id = 0},
                                    {.tag = proto::AclTag::Other, .permissions = 0, .id = 0}};
    auto root = dir("/demo", 1);
    root.meta.label = proto::Label::of("system_u:object_r:usr_t:s0");
    model::Batch first;
    first.roots = {root};
    world.apply(std::move(first));
    auto ls = file("ls", 10, 100);
    ls.meta.label = bin;
    auto cat = file("cat", 11, 100);
    cat.meta.label = bin;
    auto sshd = file("sshd", 12, 100);
    sshd.meta.label = exec;
    auto notes = file("notes", 13, 5);
    notes.meta.acl.access = shared;
    notes.meta.xattrs = std::string{"user.xdg.origin.url\0user.checksum\0", 34};
    auto team = dir("team", 14);
    team.meta.acl.defaults = shared;
    see(world, {found(1, ls), found(1, std::move(cat)), found(1, sshd), found(1, notes),
                found(1, std::move(team))});
    (void)world.take_delta();
    studio.keyframe();

    // Relabeled, an ACL taken away, and a file with a label that no other file has.
    sshd.meta.label = bin;
    notes.meta.acl = {};
    auto layer = file("layer", 15, 1);
    layer.meta.label = container;
    see(world, {found(1, std::move(sshd)), found(1, notes), found(1, std::move(layer))});
    studio.live();
    studio.keyframe();
    ls.meta.label = {};
    see(world, {found(1, std::move(ls))});
    studio.live();
    notes.meta.acl.access = {shared.front(), shared.back()};
    see(world, {found(1, std::move(notes))});
    studio.live();
}

void record_small_programs(const std::filesystem::path& path) {
    Studio studio{path};
    model::World& world = studio.world();
    model::Batch first;
    first.roots = {dir("/demo", 1)};
    world.apply(std::move(first));
    const auto runnable = [](std::string name, std::uint64_t ino, proto::ContentKind kind,
                             std::string interpreter) {
        auto entry = file(std::move(name), ino, 100);
        entry.meta.mode = 0100755;
        entry.meta.program =
            proto::ProgramInfo{.kind = kind, .interpreter = std::move(interpreter)};
        return entry;
    };
    auto tool = runnable("tool", 10, proto::ContentKind::Script, "python3");
    auto lib = file("libdemo.so.1", 11, 100);
    using enum proto::ElfHardening;
    lib.meta.program = proto::ProgramInfo{
        .kind = proto::ContentKind::Library, .interpreter = {}, .hardening = Checked | Relro};
    auto odd = runnable("odd", 12, proto::ContentKind::Script, "a\xff");
    see(world, {found(1, tool), found(1, lib), found(1, std::move(odd)),
                found(1, file("notes.txt", 13, 5))});
    (void)world.take_delta();
    studio.keyframe();

    // The script is replaced by a program; the library goes.
    tool.meta.program = proto::ProgramInfo{.kind = proto::ContentKind::Program,
                                           .interpreter = {},
                                           .hardening = Checked | Pie | NoExecStack | Relro |
                                                        BindNow | StackProtector | Fortify};
    see(world, {found(1, std::move(tool))});
    studio.live();
    studio.keyframe();
    see(world, {gone(1, "libdemo.so.1")});
    studio.live();
    studio.live();
}

void record_small_network(const std::filesystem::path& path) {
    Studio studio{path};
    model::World& world = studio.world();
    const auto any4 = std::string(4, '\0');
    const auto loopback = std::string{"\x7f\0\0\x01", 4};
    const auto web = proto::SocketInfo{.inode = 100,
                                       .kind = proto::SocketKind::Tcp,
                                       .state = 10,
                                       .local = any4,
                                       .local_port = 8080,
                                       .remote = any4,
                                       .user = 1000,
                                       .send_queue = 128};
    auto talk = proto::SocketInfo{.inode = 101,
                                  .kind = proto::SocketKind::Tcp,
                                  .state = 1,
                                  .local = loopback,
                                  .local_port = 40000,
                                  .remote = loopback,
                                  .remote_port = 631,
                                  .user = 1000,
                                  .rtt = 50,
                                  .sent = 10,
                                  .received = 20};
    const auto display = proto::SocketInfo{.inode = 200,
                                           .kind = proto::SocketKind::Unix,
                                           .state = 10,
                                           .path = "/run/user/1000/wayland-0",
                                           .user = 1000};
    const auto client = proto::SocketInfo{
        .inode = 201, .kind = proto::SocketKind::Unix, .state = 1, .peer = 202, .user = 1000};
    const auto served = proto::SocketInfo{.inode = 202,
                                          .kind = proto::SocketKind::Unix,
                                          .state = 1,
                                          .path = "/run/user/1000/wayland-0",
                                          .peer = 201,
                                          .user = 1000};
    const auto hidden = proto::SocketInfo{.inode = 300,
                                          .kind = proto::SocketKind::Udp,
                                          .state = 7,
                                          .local = std::string(16, '\0'),
                                          .local_port = 5353,
                                          .remote = std::string(16, '\0'),
                                          .path = "",
                                          .user = 0};
    auto server =
        process(10, 0, 1, {.threads = 1, .state = 'S'}, proto::ProcessInfo{.name = "server"});
    server.activity = proto::ProcessActivity{.sockets = {100, 101, 200, 202}, .pipes = {900}};
    auto app = process(11, 10, 2, {.threads = 1, .state = 'S'}, proto::ProcessInfo{.name = "app"});
    app.activity = proto::ProcessActivity{.sockets = {201}, .pipes = {900}};
    model::Batch first;
    first.processes = model::ProcessPass{.read_ns = 1'000, .processes = {server, app}};
    first.sockets = {web, talk, display, client, served, hidden};
    world.apply(std::move(first));
    studio.keyframe();
    studio.live();

    // A connection moves data; one closes; one comes and goes between two frames.
    talk.sent = 4096;
    talk.retransmits = 1;
    model::Batch later;
    later.sockets = {web,     talk,
                     display, client,
                     served,  proto::SocketInfo{.inode = 400, .kind = proto::SocketKind::Udp}};
    world.apply(std::move(later));
    model::Batch closed;
    closed.sockets = {web, talk, display, client, served};
    world.apply(std::move(closed));
    studio.live();
    studio.keyframe();
    model::Batch ended;
    ended.sockets = {web, display, client, served};
    world.apply(std::move(ended));
    studio.live();
}

/// What a process does while it runs: how it is scheduled, what it has loaded, what it uses, which
/// signals it gets and which files it reads.
void record_small_running(const std::filesystem::path& path) {
    Studio studio{path};
    model::World& world = studio.world();
    model::Batch scan;
    scan.roots = {dir("/usr", 1)};
    scan.sightings = {found(1, file("player", 10, 100)), found(1, file("libsound.so.1", 11, 100)),
                      found(1, file("song", 12, 5000))};
    auto player = process(
        40, 0, 1, {.threads = 2, .state = 'S'},
        proto::ProcessInfo{.name = "player", .policy = 2, .nice = -5, .realtime_priority = 20});
    player.program = key(10);
    player.code = model::LoadedCode{.libraries = {key(11), key(99)}, .writable = 1};
    player.activity = proto::ProcessActivity{.sockets = {500},
                                             .gpu_time = 1.5,
                                             .gpu_memory = 4096,
                                             .minor_faults = 100,
                                             .major_faults = 2,
                                             .waited = 0.25,
                                             .own_memory = 8192,
                                             .file_memory = 4096,
                                             .shared_memory = 1024,
                                             .stack = 2048,
                                             .code = 512,
                                             .library_code = 256,
                                             .cameras = {0},
                                             .microphones = {256, 257}};
    auto shell =
        process(41, 0, 1, {.threads = 1, .state = 'S'}, proto::ProcessInfo{.name = "shell"});
    scan.processes = {.read_ns = 1'000, .processes = {player, shell}};
    scan.sockets = {{.inode = 500, .kind = proto::SocketKind::Netlink, .path = "route"}};
    world.apply(std::move(scan));
    (void)world.take_delta();
    studio.keyframe();
    studio.live();

    // It gets a signal and reads its song. Then memory runs out, and somebody unknown has to go.
    model::Batch events;
    events.pulses.signals = {
        {.pid = 40,
         .command = "player",
         .number = 12,
         .cause = proto::SignalCause::Process,
         .sender_pid = 41,
         .sender_command = "sh\xff"},
        {.pid = 999, .command = "big", .number = 9, .cause = proto::SignalCause::OutOfMemory}};
    events.pulses.lost_signals = 3;
    events.pulses.accesses = {{.file = key(12), .pid = 40, .written = false},
                              {.file = key(10), .pid = 999, .written = true}};
    world.apply(std::move(events));
    studio.live();

    // The library goes, and the player stops listening.
    see(world, {gone(1, "libsound.so.1")});
    player.activity->microphones.clear();
    model::Batch later;
    later.processes = {.read_ns = 2'000, .processes = {player, shell}};
    world.apply(std::move(later));
    studio.live();
    studio.keyframe();
    studio.live();
}

std::string read_text(const std::filesystem::path& path) {
    std::ifstream in{path, std::ios::binary};
    return {std::istreambuf_iterator<char>{in}, std::istreambuf_iterator<char>{}};
}

} // namespace

TEST_CASE("The golden recordings end in the golden states") {
    struct Golden {
        std::string_view name;
        record::Summary expected;
    };
    const auto golden = GENERATE(
        Golden{"small", {.live_frames = 5, .keyframes = 3, .gaps = 1}},
        Golden{"facts", {.live_frames = 3, .keyframes = 2, .gaps = 0}},
        Golden{"processes", {.live_frames = 4, .keyframes = 2}},
        Golden{"lives", {.live_frames = 4, .keyframes = 2}},
        Golden{"storm", {.live_frames = 3, .keyframes = 2, .starts = 3, .ends = 2, .lost = 7}},
        Golden{"network", {.live_frames = 3, .keyframes = 2}},
        Golden{"labels", {.live_frames = 3, .keyframes = 2}},
        Golden{"audit", {.live_frames = 3, .keyframes = 2, .denials = 2}},
        Golden{"held", {.live_frames = 3, .keyframes = 2}},
        Golden{"programs", {.live_frames = 3, .keyframes = 2}},
        Golden{"compounds", {.live_frames = 3, .keyframes = 2}},
        Golden{"running", {.live_frames = 4, .keyframes = 2, .signals = 2, .accesses = 2}});
    CAPTURE(golden.name);
    const auto file =
        procpolis::common::MappedFile::open(fixture(std::format("{}.ppr", golden.name)));
    REQUIRE(file.has_value());
    record::RecordingReader reader{file->bytes()};
    record::Replay replay;
    while (const auto message = reader.next()) {
        REQUIRE(replay.apply(*message).has_value());
    }
    CHECK(reader.rest().empty());
    CHECK(replay.summary().keyframes == golden.expected.keyframes);
    CHECK(replay.summary().live_frames == golden.expected.live_frames);
    CHECK(replay.summary().gaps == golden.expected.gaps);
    CHECK(replay.summary().contradictions == 0);
    CHECK(replay.summary().starts == golden.expected.starts);
    CHECK(replay.summary().ends == golden.expected.ends);
    CHECK(replay.summary().lost == golden.expected.lost);
    CHECK(replay.summary().denials == golden.expected.denials);
    CHECK(replay.summary().signals == golden.expected.signals);
    CHECK(replay.summary().accesses == golden.expected.accesses);
    std::string text;
    record::write_canonical(replay.snapshot(), [&](std::string_view line) { text += line; });
    CHECK(text == read_text(fixture(std::format("{}.txt", golden.name))));
}

// Hidden: only run when they are named. See the note at the top before you do.
TEST_CASE("Record small.ppr again", "[.][record-golden-small]") {
    record_small_world(fixture("small.ppr"));
}
TEST_CASE("Record running.ppr again", "[.][record-golden-running]") {
    record_small_running(fixture("running.ppr"));
}
TEST_CASE("Record network.ppr again", "[.][record-golden-network]") {
    record_small_network(fixture("network.ppr"));
}
TEST_CASE("Record labels.ppr again", "[.][record-golden-labels]") {
    record_small_labels(fixture("labels.ppr"));
}
TEST_CASE("Record audit.ppr again", "[.][record-golden-audit]") {
    record_small_audit(fixture("audit.ppr"));
}
TEST_CASE("Record compounds.ppr again", "[.][record-golden-compounds]") {
    record_small_compounds(fixture("compounds.ppr"));
}

TEST_CASE("Record programs.ppr again", "[.][record-golden-programs]") {
    record_small_programs(fixture("programs.ppr"));
}
TEST_CASE("Record held.ppr again", "[.][record-golden-held]") {
    record_small_held(fixture("held.ppr"));
}
TEST_CASE("Record facts.ppr again", "[.][record-golden-facts]") {
    record_small_facts(fixture("facts.ppr"));
}
TEST_CASE("Record processes.ppr again", "[.][record-golden-processes]") {
    record_small_processes(fixture("processes.ppr"));
}
TEST_CASE("Record lives.ppr again", "[.][record-golden-lives]") {
    record_small_lives(fixture("lives.ppr"));
}
TEST_CASE("Record storm.ppr again", "[.][record-golden-storm]") {
    record_small_storm(fixture("storm.ppr"));
}
