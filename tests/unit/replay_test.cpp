#include <procpolis/model/world.hpp>
#include <procpolis/record/reader.hpp>
#include <procpolis/record/replay.hpp>
#include <procpolis/record/snapshot.hpp>

#include <catch2/catch_test_macros.hpp>
#include <catch2/generators/catch_generators_range.hpp>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <random>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace model = procpolis::model;
namespace proto = procpolis::proto;
using namespace procpolis::record;

namespace {

std::string canonical(proto::Snapshot snapshot) {
    std::string text;
    write_canonical(std::move(snapshot), [&](std::string_view line) { text += line; });
    return text;
}

void append(proto::Bytes& file, const proto::Bytes& message) {
    file.insert(file.end(), message.begin(), message.end());
}

/// Replays a recording up to the first error, if there is one.
std::expected<void, ReplayError> play(Replay& replay, std::span<const std::uint8_t> file) {
    RecordingReader reader{file};
    while (const auto message = reader.next()) {
        if (auto applied = replay.apply(*message); !applied) {
            return applied;
        }
    }
    return {};
}

proto::FsEntity entity(std::uint32_t id, std::uint32_t parent, std::string_view name) {
    return {.id = id, .parent = parent, .meta = {}, .name = name};
}

proto::Snapshot snapshot_of(std::vector<proto::FsEntity> entities) {
    proto::Snapshot snapshot;
    snapshot.entities = std::move(entities);
    return snapshot;
}

proto::Delta change(proto::FsEntity changed) {
    proto::Delta delta;
    delta.changed.push_back(std::move(changed));
    return delta;
}

/// Writes a recording message by message.
struct Tape {
    proto::Bytes file = proto::encode_hello();

    Tape& keyframe(std::uint64_t tick, std::vector<proto::FsEntity> entities) {
        for (const auto& chunk : proto::encode_keyframe(tick, snapshot_of(std::move(entities)))) {
            append(file, chunk);
        }
        return *this;
    }
    Tape& live(std::uint64_t tick, const proto::Delta& delta) {
        append(file, proto::encode_delta(tick, delta));
        return *this;
    }
};

ReplayError error_of(const Tape& tape) {
    Replay replay;
    const auto result = play(replay, tape.file);
    REQUIRE_FALSE(result.has_value());
    return result.error();
}

} // namespace

TEST_CASE("RecordingReader returns every message and stops where the file is cut off") {
    const auto file =
        Tape{}.keyframe(1, {entity(1, 0, "/r")}).live(2, change(entity(2, 1, "a"))).file;
    const auto count = [](std::span<const std::uint8_t> bytes) {
        RecordingReader reader{bytes};
        std::size_t messages = 0;
        while (reader.next()) {
            ++messages;
        }
        return std::pair{messages, reader.rest().size()};
    };
    CHECK(count(file) == std::pair{std::size_t{3}, std::size_t{0}});
    CHECK(count({}) == std::pair{std::size_t{0}, std::size_t{0}});
    const std::span<const std::uint8_t> whole{file};
    for (std::size_t cut = 1; cut < 60; ++cut) {
        const auto [messages, rest] = count(whole.first(whole.size() - cut));
        CHECK(messages == 2);
        CHECK(rest > 0);
    }
}

TEST_CASE("RecordingReader never trusts a size prefix") {
    for (const std::uint32_t size : {0U, 3U, 5U, 0x7fffffffU, 0xffffffffU, 0xfffffffcU}) {
        std::vector<std::uint8_t> bytes(64);
        for (unsigned i = 0; i < 4; ++i) {
            bytes[i] = static_cast<std::uint8_t>(size >> (8 * i));
        }
        RecordingReader reader{bytes};
        CHECK_FALSE(reader.next().has_value());
        CHECK(reader.rest().size() == bytes.size());
    }
}

TEST_CASE("The canonical text is sorted, exact and safe to print") {
    proto::Snapshot snapshot;
    snapshot.coverage = {.scanning = true, .unwatched = 3};
    snapshot.mounts = {{.id = 5,
                        .parent = 1,
                        .point = "/m t",
                        .root = "/",
                        .fs_type = "ext4",
                        .source = "",
                        .options = "rw",
                        .read_only = true,
                        .total = 1e12,
                        .free = 2e11,
                        .available = 1e11}};
    snapshot.entities = {{.id = 7,
                          .parent = 2,
                          .meta = {.kind = proto::EntityKind::File,
                                   .attrs = proto::FsAttrs::Immutable,
                                   .mode = 0120777,
                                   .uid = 1,
                                   .gid = 2,
                                   .links = 3,
                                   .size = 9007199254740991,
                                   .allocated = 512,
                                   .mtime = -1.25,
                                   .inode = 1e15,
                                   .target = "\xff",
                                   .capabilities = {.permitted = 1ULL << 40U,
                                                    .inheritable = 2,
                                                    .root_uid = 9,
                                                    .effective = true}},
                          .name = "a\"\\\n\x1b[31m"},
                         entity(2, 0, "/r")};
    CHECK(canonical(snapshot) ==
          "coverage scanning=1 unwatched=3\n"
          "mount 5 parent=1 \"/m t\" root=\"/\" type=\"ext4\" source=\"\" options=\"rw\" ro=1 "
          "fs_ro=0 total=1000000000000 free=200000000000 available=100000000000\n"
          "2 parent=0 kind=0 mode=0 attrs=0 uid=0 gid=0 links=0 size=0 allocated=0 "
          "mtime=0.000000000 inode=0 \"/r\"\n"
          "7 parent=2 kind=2 mode=120777 attrs=4 uid=1 gid=2 links=3 size=9007199254740991 "
          "allocated=512 mtime=-1.250000000 inode=1000000000000000 \"a\\x22\\x5c\\x0a\\x1b[31m\" "
          "-> \"\\xff\" caps=10000000000/2/1/9\n");
    proto::Snapshot running;
    running.processes = {{.id = 9,
                          .parent = 2,
                          .program = 7,
                          .pid = 4321,
                          .started = 12.34,
                          .info = {.flags = proto::ProcessFlags::Hidden,
                                   .name = "a b",
                                   .command = std::string{"x\0y\0", 4},
                                   .exe = "/x",
                                   .cwd = "/",
                                   .root = "/r"}},
                         {.id = 2, .info = {}}};
    running.usage = {
        .read_ns = 77,
        .entries = {
            {.id = 9,
             .usage = {.user = 1.5, .system = 0.01, .memory = 4096, .threads = 3, .state = 'S'}},
            {.id = 2, .usage = {}}}};
    running.activities = {{.id = 9,
                           .read_ns = 5,
                           .read = 0,
                           .yielded = 4,
                           .open = {1, 0, 2},
                           .memory = {{.inode = 8, .size = 4096, .name = "m"}},
                           .thread_names = std::string{"t\0", 2}}};
    CHECK(
        canonical(running) ==
        "coverage scanning=0 unwatched=0\n"
        "process 2 parent=0 program=0 pid=0 started=0.000000000 flags=0 \"\" command=\"\" exe=\"\" "
        "cwd=\"\" root=\"\"\n"
        "process 9 parent=2 program=7 pid=4321 started=12.339999999 flags=2 \"a b\" "
        "command=\"x\\x00y\\x00\" exe=\"/x\" cwd=\"/\" root=\"/r\"\n"
        "usage read=77\n"
        "usage 2 user=0.000000000 system=0.000000000 memory=0 threads=0 state=\"\\x00\"\n"
        "usage 9 user=1.500000000 system=0.010000000 memory=4096 threads=3 state=\"S\"\n"
        "activity 9 time=5 read=0 written=? yielded=4 preempted=0 oom=0 processor=0 open=1,0,2 "
        "threads=\"t\\x00\"\n"
        "memory 8 of=9 size=4096 \"m\"\n");
    const auto hash = state_hash(snapshot);
    snapshot.entities[0].meta.uid = 2;
    CHECK(state_hash(snapshot) != hash);
}

TEST_CASE("Replay refuses streams that can't be right") {
    const auto root = entity(1, 0, "/r");
    const auto more = change(entity(2, 1, "a"));

    Tape headless;
    headless.file = proto::encode_delta(1, more);
    CHECK(error_of(headless) == ReplayError::NotARecording);
    CHECK(error_of(Tape{}.live(1, more)) == ReplayError::MissingFrames); // no keyframe yet
    CHECK(error_of(Tape{}.keyframe(1, {root}).live(3, more)) == ReplayError::MissingFrames);
    CHECK(error_of(Tape{}.keyframe(1, {root}).live(1, more)) == ReplayError::MissingFrames);
    CHECK(error_of(Tape{}.keyframe(5, {root}).keyframe(4, {root})) == ReplayError::Unexpected);

    Tape twice;
    append(twice.file, proto::encode_hello());
    CHECK(error_of(twice) == ReplayError::Unexpected);
    Tape from_client;
    append(from_client.file, proto::encode_auth("12345678"));
    Replay replay;
    CHECK_FALSE(replay.apply(from_client.file).has_value()); // two messages at once

    proto::Bytes garbage(64, 0x41);
    CHECK(Replay{}.apply(garbage).error() == ReplayError::NotARecording);
}

TEST_CASE("Replay notices gaps and keyframes that contradict the frames before them") {
    const auto root = entity(1, 0, "/r");
    const auto a = entity(2, 1, "a");
    Replay replay;
    REQUIRE(
        play(replay, Tape{}.keyframe(1, {root}).live(2, change(a)).keyframe(2, {a, root}).file));
    CHECK(replay.summary().keyframes == 2);
    CHECK(replay.summary().live_frames == 1);
    CHECK(replay.summary().gaps == 0);
    CHECK(replay.summary().contradictions == 0);

    Replay gap;
    REQUIRE(play(gap, Tape{}.keyframe(1, {root}).keyframe(9, {root, a}).live(10, {}).file));
    CHECK(gap.summary().gaps == 1);
    CHECK(gap.summary().contradictions == 0);

    Replay wrong;
    REQUIRE(play(wrong, Tape{}.keyframe(1, {root}).live(2, change(a)).keyframe(2, {root}).file));
    CHECK(wrong.summary().contradictions == 1);
}

TEST_CASE("Replay keeps the last complete state when a keyframe is cut off") {
    const std::string name(255, 'n');
    std::vector<proto::FsEntity> many(10'000, entity(0, 1, name));
    for (std::uint32_t i = 0; i < many.size(); ++i) {
        many[i].id = i + 1;
    }
    auto tape = Tape{}.keyframe(1, {entity(1, 0, "/r")}).keyframe(5, many);
    tape.file.resize(tape.file.size() - 8);
    Replay replay;
    REQUIRE(play(replay, tape.file));
    CHECK(replay.snapshot().entities.size() == 1);
    CHECK(replay.summary().keyframes == 1);
}

TEST_CASE("Replaying a recording gives the state of the model") {
    const auto seed = GENERATE(range(1U, 21U));
    CAPTURE(seed);
    std::mt19937 rng{seed};
    const auto pick = [&](std::uint32_t n) { return static_cast<std::uint32_t>(rng() % n); };
    const auto key = [](std::uint64_t ino) { return model::FileKey{.dev = 1, .ino = ino}; };
    const auto directory = [&](std::string name, std::uint64_t ino) {
        return model::Entry{.name = std::move(name),
                            .key = key(ino),
                            .meta = {.kind = proto::EntityKind::Dir, .mode = 040755}};
    };
    model::World world;
    Tape tape;
    std::uint64_t tick = 0;
    std::vector<model::ProcessSighting> processes;
    std::size_t happened = 0;
    const auto keyframe = [&] {
        for (const auto& chunk : proto::encode_keyframe(tick, world.snapshot())) {
            append(tape.file, chunk);
        }
    };
    keyframe(); // of an empty world
    for (int step = 0; step < 200; ++step) {
        model::Batch batch;
        batch.roots.push_back(directory("/r", 1));
        for (std::uint32_t i = pick(5); i > 0; --i) {
            // Directories 2 to 4 are always directly below the root, so none contains itself.
            const bool is_dir = pick(5) == 0;
            const std::uint64_t in = is_dir ? 1 : 1 + pick(4);
            auto entry = is_dir ? directory("d" + std::to_string(pick(4)), 2 + pick(3))
                                : model::Entry{.name = std::string(1, static_cast<char>(pick(256))),
                                               .key = key(10 + pick(30)),
                                               .meta = {.kind = proto::EntityKind::File,
                                                        .size = static_cast<double>(pick(1000)),
                                                        .mtime = pick(1U << 31U) / 7.0,
                                                        .target = std::string(pick(3), 't')}};
            batch.sightings.push_back(
                {.dir = key(in), .entry = std::move(entry), .gone = pick(3) == 0});
        }
        if (pick(10) == 0) {
            batch.coverage = {.scanning = pick(2) == 0, .unwatched = pick(3)};
            batch.mounts = {{.id = pick(5),
                             .parent = 0,
                             .point = "/",
                             .root = "/",
                             .fs_type = "x",
                             .source = "",
                             .options = "",
                             .free = static_cast<double>(pick(100))}};
        }
        for (std::uint32_t i = pick(3); i > 0; --i) {
            // Few names and values, so that groups come again, the same or different.
            proto::Facts facts{.name = std::string(1, static_cast<char>('a' + pick(4))),
                               .read_ns = rng(),
                               .entries = {}};
            for (std::uint32_t n = pick(3); n > 0; --n) {
                facts.entries.push_back(
                    {.item = std::string(pick(2), 'i'),
                     .key = std::string(1, static_cast<char>('a' + pick(3))),
                     .number = pick(3) / 4.0,
                     .text = std::string(pick(2), 't'),
                     .unit = proto::FactUnit{static_cast<std::uint8_t>(pick(3))},
                     .counter = pick(4) == 0});
            }
            batch.facts.push_back(std::move(facts));
        }
        if (pick(4) == 0) {
            std::erase_if(processes, [&](const auto&) { return pick(4) == 0; });
            for (std::uint32_t pid = 1; pid < 6; ++pid) { // few, so that they are used again
                if (pick(3) == 0 &&
                    !std::ranges::contains(processes, pid, &model::ProcessSighting::pid)) {
                    processes.push_back({.pid = pid,
                                         .started = static_cast<double>(step),
                                         .usage = {},
                                         .info = {},
                                         .program = {}});
                }
            }
            for (auto& process : processes) {
                process.parent_pid = pick(7);
                process.usage.user += pick(2);
                process.info.reset();
                process.activity.reset();
                if (pick(3) == 0) {
                    process.activity = proto::ProcessActivity{.yielded = pick(3) / 1.0};
                }
                if (pick(3) == 0) {
                    process.info = {.name = std::string(pick(3), 'p')};
                    process.program = key(10 + pick(30));
                }
            }
            batch.processes = {.read_ns = rng(), .processes = processes};
        } else if (pick(2) == 0) { // only some of them, because something happened to them
            auto& look = batch.processes.emplace(
                model::ProcessPass{.read_ns = rng(), .processes = {}, .partial = true});
            for (std::uint32_t pid = 1; pid < 6; ++pid) {
                const auto known = std::ranges::find(processes, pid, &model::ProcessSighting::pid);
                if (pick(3) != 0) {
                    continue;
                }
                if (known != processes.end()) {
                    processes.erase(known);
                    look.gone.push_back(pid);
                } else {
                    processes.push_back({.pid = pid,
                                         .started = static_cast<double>(step),
                                         .parent_pid = pick(7),
                                         .usage = {.user = 1},
                                         .info = proto::ProcessInfo{.name = "new"},
                                         .program = key(10 + pick(30))});
                    look.processes.push_back(processes.back());
                }
            }
        }
        for (std::uint32_t i = pick(3); i > 0; --i) {
            batch.pulses.starts.push_back(
                {.program = key(10 + pick(30)), .path = "/x", .parent_pid = pick(7)});
            batch.pulses.exits.push_back({.program = {},
                                          .path = std::string(pick(2), '\xff'),
                                          .pid = pick(7),
                                          .status = static_cast<int>(pick(1U << 16U)),
                                          .lasted = pick(9) / 8.0});
            batch.pulses.lost = pick(2);
        }
        happened += batch.pulses.starts.size() + batch.pulses.exits.size() + batch.pulses.lost;
        world.apply(std::move(batch));
        if (world.has_changes() && pick(3) == 0) {
            append(tape.file, proto::encode_delta(++tick, world.take_delta()));
            if (pick(4) == 0) {
                keyframe();
            }
        }
    }
    append(tape.file, proto::encode_delta(++tick, world.take_delta()));

    Replay replay;
    REQUIRE(play(replay, tape.file));
    CHECK(replay.summary().keyframes > 3);
    CHECK(replay.summary().gaps == 0);
    CHECK(replay.summary().contradictions == 0);
    // No matter where the keyframes are, what happened is in there once.
    CHECK(replay.summary().starts + replay.summary().ends + replay.summary().lost == happened);
    CHECK(canonical(replay.snapshot()) == canonical(world.snapshot()));
}
