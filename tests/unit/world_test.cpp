#include <procpolis/model/world.hpp>

#include "must.hpp"
#include "world_paths.hpp"

#include <catch2/catch_test_macros.hpp>
#include <catch2/generators/catch_generators_range.hpp>

#include <algorithm>
#include <cstdint>
#include <iterator>
#include <map>
#include <memory>
#include <optional>
#include <random>
#include <ranges>
#include <string>
#include <utility>
#include <vector>

namespace model = procpolis::model;
namespace proto = procpolis::proto;
using procpolis::test::Client;
using procpolis::test::must;

namespace {

constexpr model::FileKey kRoot{.dev = 1, .ino = 1};

model::FileKey key(std::uint64_t ino) {
    return {.dev = 1, .ino = ino};
}

model::Entry file(std::string name, std::uint64_t ino, double size = 0) {
    return {.name = std::move(name),
            .key = key(ino),
            .meta = {.kind = proto::EntityKind::File, .size = size}};
}

model::Entry dir(std::string name, std::uint64_t ino) {
    return {.name = std::move(name), .key = key(ino), .meta = {.kind = proto::EntityKind::Dir}};
}

model::Sighting found(std::uint64_t in, model::Entry entry) {
    return {.dir = key(in), .entry = std::move(entry)};
}

model::Sighting gone(std::uint64_t in, std::string name) {
    return {
        .dir = key(in), .entry = {.name = std::move(name), .key = {}, .meta = {}}, .gone = true};
}

/// A world with the root directory "/r" (inode 1) and these entries in it.
model::World world_with(std::vector<model::Entry> entries) {
    model::World world;
    model::Batch batch;
    batch.roots.push_back(dir("/r", 1));
    batch.listings.push_back({.dir = kRoot, .meta = {}, .entries = std::move(entries)});
    world.apply(std::move(batch));
    return world;
}

void see(model::World& world, std::vector<model::Sighting> sightings) {
    model::Batch batch;
    batch.sightings = std::move(sightings);
    world.apply(std::move(batch));
}

void list(model::World& world, std::uint64_t ino, std::vector<model::Entry> entries,
          bool unreadable = false) {
    model::Batch batch;
    batch.listings.push_back(
        {.dir = key(ino), .meta = {}, .unreadable = unreadable, .entries = std::move(entries)});
    world.apply(std::move(batch));
}

Client client_of(const model::World& world) {
    Client client;
    procpolis::test::apply(client, world.snapshot().entities);
    return client;
}

std::vector<std::string> paths(const model::World& world) {
    std::vector<std::string> result;
    for (const auto& [path, meta] : procpolis::test::by_path(client_of(world))) {
        result.push_back(path);
    }
    return result;
}

using Paths = std::vector<std::string>;

std::uint32_t id_of(const model::World& world, const std::string& name) {
    for (const auto& entity : world.snapshot().entities) {
        if (entity.name == name) {
            return entity.id;
        }
    }
    return 0;
}

} // namespace

TEST_CASE("World links entities to their directory") {
    auto world = world_with({dir("sub", 2), file("a", 3)});
    list(world, 2, {file("b", 4)});
    CHECK(paths(world) == Paths{"/r", "/r/a", "/r/sub", "/r/sub/b"});
    CHECK(world.size() == 4);
}

TEST_CASE("World keeps the ID of a renamed file, whatever is reported first") {
    auto world = world_with({dir("sub", 2), file("a", 3)});
    const auto id = id_of(world, "a");

    SECTION("the old name first") {
        see(world, {gone(1, "a"), found(2, file("b", 3))});
    }
    SECTION("the new name first") {
        see(world, {found(2, file("b", 3)), gone(1, "a")});
    }
    CHECK(paths(world) == Paths{"/r", "/r/sub", "/r/sub/b"});
    CHECK(id_of(world, "b") == id);
}

TEST_CASE("World moves a directory with its contents as one change") {
    auto world = world_with({dir("from", 2), dir("to", 3)});
    list(world, 2, {file("x", 4), file("y", 5)});
    (void)world.take_delta();
    see(world, {gone(1, "from"), found(3, dir("moved", 2))});
    CHECK(paths(world) == Paths{"/r", "/r/to", "/r/to/moved", "/r/to/moved/x", "/r/to/moved/y"});
    const auto delta = world.take_delta();
    CHECK(delta.changed.size() == 1);
    CHECK(delta.deleted.empty());
}

TEST_CASE("World keeps a hard-linked file until its last name is gone") {
    auto world = world_with({file("first", 2), file("second", 2)});
    CHECK(paths(world) == Paths{"/r", "/r/first"});
    const auto id = id_of(world, "first");
    see(world, {gone(1, "first")});
    CHECK(paths(world) == Paths{"/r", "/r/second"});
    CHECK(id_of(world, "second") == id);
    see(world, {gone(1, "second")});
    CHECK(paths(world) == Paths{"/r"});
}

TEST_CASE("World replaces a file when its name is given to another one") {
    auto world = world_with({file("config", 2), file("config.tmp", 3)});
    const auto old_id = id_of(world, "config");
    const auto new_id = id_of(world, "config.tmp");
    (void)world.take_delta();
    see(world, {gone(1, "config.tmp"), found(1, file("config", 3))});
    CHECK(paths(world) == Paths{"/r", "/r/config"});
    CHECK(id_of(world, "config") == new_id);
    CHECK(world.take_delta().deleted == std::vector{old_id});
}

TEST_CASE("World tells a reused inode number apart by its birth time") {
    auto world = world_with({file("a", 2)});
    const auto id = id_of(world, "a");
    auto reborn = file("a", 2);
    reborn.key.birth_ns = 5;
    see(world, {found(1, reborn)});
    CHECK(paths(world) == Paths{"/r", "/r/a"});
    CHECK(id_of(world, "a") != id);
}

TEST_CASE("World deletes everything inside a deleted directory") {
    auto world = world_with({dir("d", 2)});
    list(world, 2, {dir("e", 3)});
    list(world, 3, {file("f", 4)});
    (void)world.take_delta();
    see(world, {gone(1, "d")});
    CHECK(paths(world) == Paths{"/r"});
    CHECK(world.take_delta().deleted.size() == 3);
}

TEST_CASE("A listing removes what it doesn't mention") {
    auto world = world_with({file("a", 2), file("b", 3)});
    list(world, 1, {file("b", 3), file("c", 4)});
    CHECK(paths(world) == Paths{"/r", "/r/b", "/r/c"});
}

TEST_CASE("World marks a directory unreadable, and readable again") {
    auto world = world_with({dir("d", 2)});
    const auto attrs = [&] {
        for (const auto& entity : world.snapshot().entities) {
            if (entity.name == "d") {
                return entity.meta.attrs;
            }
        }
        return proto::FsAttrs{};
    };
    list(world, 2, {}, true);
    CHECK(attrs() == proto::FsAttrs::Unreadable);
    see(world, {found(1, dir("d", 2))}); // seeing its name says nothing about its contents
    CHECK(attrs() == proto::FsAttrs::Unreadable);
    list(world, 2, {file("x", 3)});
    CHECK(attrs() == proto::FsAttrs{});
}

TEST_CASE("World ignores observations about things it doesn't know") {
    auto world = world_with({file("a", 2)});
    list(world, 77, {file("lost", 78)});
    see(world,
        {found(77, file("lost", 78)), gone(1, "never-there"), found(2, file("in-a-file", 9))});
    CHECK(paths(world) == Paths{"/r", "/r/a"});
}

TEST_CASE("Clients never hear of a file that came and went within a tick") {
    auto world = world_with({});
    (void)world.take_delta();
    see(world, {found(1, file("tmp", 2))});
    see(world, {gone(1, "tmp")});
    CHECK(world.take_delta() == proto::Delta{});
}

TEST_CASE("World reports a new mount table once, and only if it is different") {
    auto world = world_with({});
    (void)world.take_delta();
    const auto mount_table = [&](std::string point) {
        model::Batch batch;
        batch.mounts.emplace(1).front().point = std::move(point);
        world.apply(std::move(batch));
    };
    mount_table("/a");
    CHECK(world.take_delta().mounts == world.snapshot().mounts);
    mount_table("/a");
    CHECK_FALSE(world.has_changes());
    mount_table("/b");
    CHECK(world.has_changes());
}

TEST_CASE("World passes facts on if they changed or if they count something") {
    model::World world;
    std::uint64_t now = 0;
    const auto report = [&](std::string name, double number, bool counter) {
        model::Batch batch;
        batch.facts = {
            {.name = std::move(name),
             .read_ns = ++now,
             .entries = {
                 {.item = "", .key = "k", .number = number, .text = "", .counter = counter}}}};
        world.apply(std::move(batch));
    };
    report("memory", 1, false);
    report("cpu", 5, true);
    auto delta = world.take_delta();
    REQUIRE(delta.facts.size() == 2);
    CHECK(delta.facts == world.snapshot().facts);
    CHECK(delta.facts[0].name == "cpu"); // sorted

    report("memory", 1, false); // nothing new
    CHECK_FALSE(world.has_changes());
    report("cpu", 5, true); // stands still, so its rate is zero now
    delta = world.take_delta();
    REQUIRE(delta.facts.size() == 1);
    CHECK(delta.facts[0].read_ns == now);
    report("memory", 2, false);
    report("memory", 1, false); // back to what clients know, which is harmless to repeat
    CHECK(world.take_delta().facts.size() == 1);
    CHECK_FALSE(world.has_changes());
}

TEST_CASE("An observation that changes nothing produces no delta") {
    auto world = world_with({file("a", 2, 5)});
    (void)world.take_delta();
    see(world, {found(1, file("a", 2, 5))});
    CHECK_FALSE(world.has_changes());
}

namespace {

/// A filesystem in memory: the truth that the model has to follow.
class FakeFs {
public:
    explicit FakeFs(std::uint32_t seed) : rng_{seed} { nodes_[1].is_dir = true; }

    /// Performs one random operation and remembers which names it touched.
    void mutate() {
        const auto parent = random_dir();
        switch (pick(8)) {
        case 0:
        case 1:
            create(parent, pick(4) == 0);
            break;
        case 2: // change a file
            if (const auto name = random_name(parent); !name.empty()) {
                nodes_[nodes_[parent].children[name]].size = static_cast<double>(pick(1000));
                touch(parent, name);
            }
            break;
        case 3: // hard link
            if (const auto name = random_name(parent); !name.empty()) {
                const auto ino = nodes_[parent].children[name];
                if (!nodes_[ino].is_dir) {
                    place(random_dir(), fresh_name(), ino);
                }
            }
            break;
        case 4: // delete, recursively
            if (const auto name = random_name(parent); !name.empty()) {
                remove(parent, name);
            }
            break;
        default: // rename, often over something that exists
            if (const auto name = random_name(parent); !name.empty()) {
                const auto target = random_dir();
                const auto ino = nodes_[parent].children[name];
                if (nodes_[ino].is_dir && is_inside(target, ino)) {
                    break;
                }
                auto new_name = pick(2) == 0 ? random_name(target) : fresh_name();
                if (new_name.empty() || (target == parent && new_name == name)) {
                    break;
                }
                if (nodes_[target].children.contains(new_name)) {
                    if (is_inside(parent, nodes_[target].children[new_name])) {
                        break;
                    }
                    remove(target, new_name);
                }
                nodes_[parent].children.erase(name);
                touch(parent, name);
                place(target, new_name, ino);
            }
        }
    }

    /// What a source reports for the touched names, in random order.
    model::Batch observe() {
        model::Batch batch;
        std::ranges::shuffle(touched_, rng_);
        for (const auto& [parent, name] : std::exchange(touched_, {})) {
            if (!nodes_.contains(parent)) {
                continue;
            }
            const auto child = nodes_[parent].children.find(name);
            if (child == nodes_[parent].children.end()) {
                batch.sightings.push_back(gone(parent, name));
                continue;
            }
            batch.sightings.push_back(found(parent, entry(name, child->second)));
            if (nodes_[child->second].is_dir) {
                list_tree(batch, child->second);
            }
        }
        return batch;
    }

    /// The complete state, as a scan would report it.
    model::Batch scan() {
        model::Batch batch;
        batch.roots.push_back(dir("/r", 1));
        list_tree(batch, 1);
        return batch;
    }

private:
    struct Node {
        bool is_dir{false};
        double size{0};
        std::map<std::string, std::uint64_t> children;
    };

    std::size_t pick(std::size_t n) {
        return std::uniform_int_distribution<std::size_t>{0, n - 1}(rng_);
    }
    std::string fresh_name() { return "n" + std::to_string(pick(40)); }
    std::uint64_t random_dir() {
        std::vector<std::uint64_t> dirs;
        for (const auto& [ino, node] : nodes_) {
            if (node.is_dir) {
                dirs.push_back(ino);
            }
        }
        return dirs[pick(dirs.size())];
    }
    std::string random_name(std::uint64_t parent) {
        const auto& children = nodes_[parent].children;
        return children.empty()
                   ? std::string{}
                   : std::next(children.begin(), static_cast<std::ptrdiff_t>(pick(children.size())))
                         ->first;
    }
    void touch(std::uint64_t parent, const std::string& name) {
        touched_.emplace_back(parent, name);
    }
    void create(std::uint64_t parent, bool is_dir) {
        const auto name = fresh_name();
        if (!nodes_[parent].children.contains(name)) {
            nodes_[++last_ino_].is_dir = is_dir;
            place(parent, name, last_ino_);
        }
    }
    void place(std::uint64_t parent, const std::string& name, std::uint64_t ino) {
        if (nodes_[parent].children.try_emplace(name, ino).second) {
            touch(parent, name);
        }
    }
    void remove(std::uint64_t parent, const std::string& name) {
        const auto ino = nodes_[parent].children[name];
        while (nodes_[ino].is_dir && !nodes_[ino].children.empty()) {
            remove(ino, std::string{nodes_[ino].children.begin()->first});
        }
        nodes_[parent].children.erase(name);
        touch(parent, name);
        const bool linked = std::ranges::any_of(nodes_, [&](const auto& item) {
            return std::ranges::any_of(item.second.children,
                                       [&](const auto& child) { return child.second == ino; });
        });
        if (!linked) {
            nodes_.erase(ino);
        }
    }
    bool is_inside(std::uint64_t ino, std::uint64_t ancestor) {
        return ino == ancestor || std::ranges::any_of(nodes_[ancestor].children, [&](auto& child) {
                   return nodes_[child.second].is_dir && is_inside(ino, child.second);
               });
    }
    model::Entry entry(const std::string& name, std::uint64_t ino) {
        return nodes_[ino].is_dir ? dir(name, ino) : file(name, ino, nodes_[ino].size);
    }
    void list_tree(model::Batch& batch, std::uint64_t ino) {
        model::Listing listing;
        listing.dir = key(ino);
        for (const auto& [name, child] : nodes_[ino].children) {
            listing.entries.push_back(entry(name, child));
        }
        batch.listings.push_back(std::move(listing));
        for (const auto& [name, child] : nodes_[ino].children) {
            if (nodes_[child].is_dir) {
                list_tree(batch, child);
            }
        }
    }

    std::mt19937 rng_;
    std::map<std::uint64_t, Node> nodes_;
    std::uint64_t last_ino_{1};
    std::vector<std::pair<std::uint64_t, std::string>> touched_;
};

} // namespace

namespace {

model::ProcessSighting process(std::uint32_t pid, std::uint32_t parent, double started = 1) {
    return {.pid = pid,
            .started = started,
            .parent_pid = parent,
            .usage = {},
            .info = proto::ProcessInfo{.name = "p" + std::to_string(pid)},
            .program = {},
            .tracer_pid = {}};
}

void pass(model::World& world, std::uint64_t read_ns,
          std::vector<model::ProcessSighting> processes) {
    model::Batch batch;
    batch.processes = {.read_ns = read_ns, .processes = std::move(processes)};
    world.apply(std::move(batch));
}

/// Processes by PID, so that a test can ask for them.
std::map<std::uint32_t, proto::ProcessEntity> processes(const model::World& world) {
    std::map<std::uint32_t, proto::ProcessEntity> result;
    for (auto& entity : world.snapshot().processes) {
        result.emplace(entity.pid, entity);
    }
    return result;
}

} // namespace

TEST_CASE("World links processes to their parents and to the files they run") {
    auto world = world_with({file("bash", 2), file("other", 3)});
    auto shell = process(10, 1);
    shell.program = key(2);
    auto child = process(11, 10);
    child.program = key(99); // a file that isn't in the city
    pass(world, 1, {child, shell, process(1, 0)});
    auto known = processes(world);
    CHECK(known.at(1).parent == 0);
    CHECK(known.at(10).parent == known.at(1).id);
    CHECK(known.at(11).parent == known.at(10).id); // although it was listed first
    CHECK(known.at(10).program == id_of(world, "bash"));
    CHECK(known.at(11).program == 0);
    CHECK(world.take_delta().processes.size() == 3);

    SECTION("a file that appears later") {
        see(world, {found(1, file("new", 99))});
        const auto delta = world.take_delta();
        REQUIRE(delta.processes.size() == 1);
        CHECK(delta.processes[0].pid == 11);
        CHECK(delta.processes[0].program == id_of(world, "new"));
        CHECK_FALSE(delta.usage.has_value()); // nobody looked
    }
    SECTION("a file that is deleted") {
        see(world, {gone(1, "bash")});
        const auto delta = world.take_delta();
        REQUIRE(delta.processes.size() == 1);
        CHECK(delta.processes[0].program == 0);
    }
    SECTION("a debugger that comes and goes") {
        shell.tracer_pid = 11;
        pass(world, 2, {process(1, 0), shell, child});
        auto delta = world.take_delta();
        REQUIRE(delta.processes.size() == 1);
        CHECK(delta.processes[0].tracer == known.at(11).id);
        pass(world, 3, {process(1, 0), shell});
        delta = world.take_delta();
        REQUIRE(delta.processes.size() == 1);
        CHECK(delta.processes[0].tracer == 0);
        CHECK(processes(world).at(10) == delta.processes[0]);
    }
    SECTION("a parent that ends, so that another process takes over its child") {
        pass(world, 2, {process(1, 0), process(11, 1)});
        const auto delta = world.take_delta();
        CHECK(delta.ended == std::vector{known.at(10).id});
        CHECK(processes(world).at(11).parent == known.at(1).id);
    }
}

TEST_CASE("Clients always know which libraries a process has loaded, however files come and go") {
    const auto seed = GENERATE(range(1U, 30U));
    CAPTURE(seed);
    std::mt19937 rng{seed};
    const auto pick = [&](std::uint32_t n) { return static_cast<std::uint32_t>(rng() % n); };
    constexpr std::uint32_t kFirst = 10; // inodes 10 to 17 are libraries that come and go
    auto world = world_with({});
    std::map<std::uint32_t, bool> exists;
    std::map<std::uint32_t, std::vector<std::uint32_t>> loaded; // inodes by PID
    std::map<std::uint32_t, std::vector<std::uint32_t>> client; // IDs of files by ID of the process
    for (std::uint64_t step = 1; step < 100; ++step) {
        for (std::uint32_t i = pick(3); i > 0; --i) {
            const auto inode = kFirst + pick(8);
            const auto name = "lib" + std::to_string(inode);
            exists[inode] = !exists[inode];
            see(world, {exists[inode] ? found(1, file(name, inode)) : gone(1, name)});
        }
        std::vector<model::ProcessSighting> all;
        for (std::uint32_t pid = 1; pid < 5; ++pid) {
            auto sighting = process(pid, 0);
            if (!loaded.contains(pid) || pick(6) == 0) {
                auto& code = sighting.code.emplace();
                loaded[pid].clear();
                for (std::uint32_t inode = kFirst; inode < kFirst + 8; ++inode) {
                    if (pick(2) == 0) {
                        code.libraries.push_back(key(inode));
                        loaded[pid].push_back(inode);
                    }
                }
            }
            all.push_back(std::move(sighting));
        }
        pass(world, step, std::move(all));
        if (pick(3) == 0) {
            continue; // a tick can hold more than one look
        }
        const auto before = processes(world);
        const auto delta = world.take_delta();
        for (const auto& entity : delta.processes) {
            client[entity.id] = entity.libraries;
        }
        for (const auto& [pid, entity] : processes(world)) {
            std::vector<std::uint32_t> expected;
            for (const auto inode : loaded.at(pid)) {
                if (exists[inode]) {
                    expected.push_back(id_of(world, "lib" + std::to_string(inode)));
                }
            }
            std::ranges::sort(expected);
            REQUIRE(entity.libraries == expected);
            REQUIRE(before.at(pid).libraries == expected); // also before the changes were taken
            REQUIRE(client.at(entity.id) == expected);
        }
    }
}

TEST_CASE("World tells processes apart that had the same PID") {
    model::World world;
    pass(world, 1, {process(10, 0, 1), process(11, 10, 1)});
    const auto first = processes(world);
    (void)world.take_delta();
    pass(world, 2, {process(10, 0, 2.5), process(11, 10, 1)});
    const auto second = processes(world);
    CHECK(second.at(10).id != first.at(10).id);
    CHECK(second.at(11).id == first.at(11).id);
    CHECK(second.at(11).parent == second.at(10).id);
    const auto delta = world.take_delta();
    CHECK(delta.ended == std::vector{first.at(10).id});
    CHECK(delta.processes.size() == 2);
}

TEST_CASE("World sends only what changed about processes, but every pass") {
    model::World world;
    auto busy = process(10, 0);
    auto idle = process(11, 0);
    pass(world, 1, {busy, idle});
    (void)world.take_delta();

    // Without details, which are read less often. What was known about them still stands.
    busy.info.reset();
    busy.usage.user = 0.5;
    idle.info.reset();
    auto unknown = process(12, 0);
    unknown.info.reset();
    pass(world, 2, {busy, idle, unknown});
    auto delta = world.take_delta();
    CHECK(delta.processes.empty());
    const auto usage = must(delta.usage);
    CHECK(usage.read_ns == 2);
    REQUIRE(usage.entries.size() == 1);
    CHECK(usage.entries[0].usage.user == 0.5);
    CHECK(processes(world).at(10).info.name == "p10");
    CHECK(must(world.snapshot().usage).entries.size() == 2);

    // Nothing was used: a client has to hear that, or its processes stay busy forever.
    pass(world, 3, {busy, idle});
    CHECK(world.has_changes());
    delta = world.take_delta();
    CHECK(must(delta.usage).entries.empty());

    // One that nobody has heard of ends in silence.
    pass(world, 4, {busy, idle, process(13, 0)});
    pass(world, 5, {busy, idle});
    delta = world.take_delta();
    CHECK(delta.ended.empty());
    CHECK(delta.processes.empty());
}

TEST_CASE("World hands on activities when they were read, and forgets them with the process") {
    model::World world;
    auto busy = process(10, 0);
    busy.activity = proto::ProcessActivity{.yielded = 3};
    pass(world, 7, {busy, process(11, 0)});
    auto delta = world.take_delta();
    REQUIRE(delta.activities.size() == 1);
    CHECK(delta.activities[0].id == processes(world).at(10).id);
    CHECK(delta.activities[0].read_ns == 7);

    busy.activity.reset(); // not read again: what was known still stands
    pass(world, 8, {busy});
    CHECK(world.take_delta().activities.empty());
    CHECK(must(world.snapshot().usage).read_ns == 8);
    REQUIRE(world.snapshot().activities.size() == 1);
    CHECK(world.snapshot().activities[0].read_ns == 7);

    pass(world, 9, {});
    CHECK(world.snapshot().activities.empty());
}

TEST_CASE("A look at some processes says nothing about the others") {
    model::World world;
    const auto look = [&](std::vector<model::ProcessSighting> found,
                          std::vector<std::uint32_t> gone) {
        model::Batch batch;
        batch.processes = {
            .read_ns = 5, .processes = std::move(found), .partial = true, .gone = std::move(gone)};
        world.apply(std::move(batch));
    };
    look({process(9, 0)}, {}); // before the first pass, which would find it
    CHECK_FALSE(world.has_changes());

    pass(world, 1, {process(10, 0), process(11, 10)});
    const auto before = processes(world);
    (void)world.take_delta();

    auto renamed = process(10, 0);
    renamed.info = proto::ProcessInfo{.name = "other"};
    renamed.usage.user = 3;
    look({renamed, process(12, 10)}, {});
    REQUIRE(world.has_changes());
    auto delta = world.take_delta();
    CHECK(delta.processes.size() == 2);
    CHECK_FALSE(delta.usage.has_value()); // it would say that all the others are idle
    CHECK(processes(world).size() == 3);
    // A client that comes now must not know more than the one that followed.
    CHECK(must(world.snapshot().usage).entries.size() == 2);
    CHECK(must(world.snapshot().usage).entries[0].usage.user == 0);

    look({}, {11, 99});
    delta = world.take_delta();
    CHECK(delta.ended == std::vector{before.at(11).id});
    CHECK(processes(world).size() == 2);

    pass(world, 6, {renamed, process(12, 10)});
    delta = world.take_delta();
    CHECK(delta.processes.empty());
    CHECK(must(delta.usage).entries.size() == 2);
    pass(world, 7, {renamed});
    CHECK(processes(world).size() == 1); // the look didn't keep anybody alive
}

TEST_CASE("World says once what happened, and where") {
    auto world = world_with({file("cc", 2)});
    pass(world, 1, {process(10, 0)});
    (void)world.take_delta();
    const auto make = processes(world).at(10).id;

    model::Batch batch;
    batch.pulses = {
        .starts = {{.program = key(2), .path = "/usr/bin/cc", .parent_pid = 10},
                   {.program = key(99), .path = "/elsewhere", .parent_pid = 11}},
        .exits = {{.program = key(2), .path = "/usr/bin/cc", .pid = 12, .status = 256, .lasted = 2},
                  {.program = {}, .path = "", .pid = 10, .status = 9}},
        .lost = 3,
        .denials = {{.pid = 10, .command = "make", .target_class = "file"},
                    {.pid = 77, .command = "gone", .target_class = "dir"}}};
    batch.processes = {.read_ns = 2, .processes = {}, .partial = true, .gone = {10}};
    world.apply(std::move(batch));
    REQUIRE(world.has_changes());
    const auto happened = world.take_delta().happened;
    const auto cc = id_of(world, "cc");
    CHECK(happened ==
          proto::Happened{
              .starts = {{.program = cc, .path = "", .parent = make},
                         {.program = 0, .path = "/elsewhere", .parent = 0}},
              .ends = {{.program = cc, .path = "", .status = 256, .lasted = 2},
                       // It is gone with the same batch, but a client still has it.
                       {.program = 0, .path = "", .process = make, .status = 9}},
              .lost = 3,
              .denials = {{.process = make, .pid = 10, .command = "make", .target_class = "file"},
                          {.process = 0, .pid = 77, .command = "gone", .target_class = "dir"}}});
    CHECK_FALSE(world.has_changes());
    CHECK(world.take_delta().happened.empty());
}

TEST_CASE("World finds who got a signal, who sent it, and which file is used") {
    auto world = world_with({file("cc", 2)});
    auto compiler = process(10, 0);
    compiler.program = key(2);
    pass(world, 1, {compiler, process(11, 0)});
    (void)world.take_delta();
    const auto cc = processes(world).at(10).id;
    const auto killer = processes(world).at(11).id;

    model::Batch batch;
    batch.pulses.signals = {
        {.pid = 10, .command = "cc", .number = 15, .sender_pid = 11, .sender_command = "kill"},
        {.pid = 77, .command = "gone", .number = 9, .cause = proto::SignalCause::OutOfMemory}};
    batch.pulses.accesses = {{.file = key(2), .pid = 11, .written = true},
                             {.file = key(99), .pid = 11, .written = false}};
    world.apply(std::move(batch));
    const auto happened = world.take_delta().happened;
    const auto id = id_of(world, "cc");
    CHECK(
        happened.signals ==
        std::vector<proto::Signal>{
            {.process = cc,
             .pid = 10,
             .command = "cc",
             .program = id,
             .number = 15,
             .sender = killer,
             .sender_pid = 11,
             .sender_command = "kill"},
            {.pid = 77, .command = "gone", .number = 9, .cause = proto::SignalCause::OutOfMemory}});
    // Files that aren't in the city are left out: nobody could show them.
    CHECK(happened.accesses ==
          std::vector<proto::Access>{{.file = id, .process = killer, .written = true}});

    // A flood of signals takes no place from anything else.
    batch = {};
    batch.pulses.signals.resize(500);
    batch.pulses.starts.resize(10);
    batch.pulses.accesses.assign(2000, {.file = key(2), .pid = 11, .written = false});
    world.apply(std::move(batch));
    const auto flood = world.take_delta().happened;
    CHECK(flood.signals.size() == model::World::kMaxSignals);
    CHECK(flood.lost_signals == 500 - model::World::kMaxSignals);
    CHECK(flood.accesses.size() == model::World::kMaxAccesses);
    CHECK(flood.starts.size() == 10);
    CHECK(flood.lost == 0);
}

TEST_CASE("A storm doesn't fill the memory, and what is left out is counted") {
    model::World world;
    for (int i = 0; i < 3; ++i) {
        model::Batch batch;
        batch.pulses.starts.resize(400);
        batch.pulses.exits.resize(150);
        batch.pulses.denials.resize(50);
        world.apply(std::move(batch));
    }
    const auto happened = world.take_delta().happened;
    CHECK(happened.starts.size() + happened.ends.size() + happened.denials.size() ==
          model::World::kMaxPulses);
    CHECK(happened.lost == 800);
}

TEST_CASE("World always knows who is there, however it gets to know") {
    const auto seed = GENERATE(range(1U, 40U));
    CAPTURE(seed);
    std::mt19937 rng{seed};
    const auto pick = [&](std::uint32_t n) { return static_cast<std::uint32_t>(rng() % n); };
    model::World world;
    pass(world, 1, {});
    std::map<std::uint32_t, model::ProcessSighting> truth;
    std::map<std::uint32_t, std::uint32_t> clients; // PID by ID, as a client knows it
    for (std::uint64_t step = 2; step < 300; ++step) {
        std::map<std::uint32_t, bool> touched;
        for (std::uint32_t i = pick(4); i > 0; --i) { // few PIDs, so that they are used again
            const auto pid = 1 + pick(8);
            touched[pid] = true;
            if (truth.erase(pid) == 0 || pick(3) == 0) {
                truth.emplace(pid, process(pid, pick(9), static_cast<double>(step * 4 + i)));
            }
        }
        if (pick(4) == 0) {
            pass(world, step, std::ranges::to<std::vector>(truth | std::views::values));
        } else {
            model::Batch batch;
            auto& look = batch.processes.emplace(
                model::ProcessPass{.read_ns = step, .processes = {}, .partial = true});
            for (const auto& [pid, is_touched] : touched) {
                if (const auto alive = truth.find(pid); alive != truth.end()) {
                    look.processes.push_back(alive->second);
                } else {
                    look.gone.push_back(pid);
                }
            }
            world.apply(std::move(batch));
        }
        const auto known = processes(world);
        REQUIRE(known.size() == truth.size());
        for (const auto& [pid, sighting] : truth) {
            REQUIRE(known.at(pid).started == sighting.started);
        }
        if (pick(2) == 0) {
            const auto delta = world.take_delta();
            for (const auto& entity : delta.processes) {
                clients[entity.id] = entity.pid;
            }
            for (const auto id : delta.ended) {
                REQUIRE(clients.erase(id) == 1);
            }
            REQUIRE(clients.size() == truth.size());
        }
    }
}

TEST_CASE("Invariants of ADR 0003 hold for random changes") {
    const auto seed = GENERATE(range(1U, 40U));
    CAPTURE(seed);
    FakeFs fs{seed};
    std::mt19937 rng{seed};
    model::World world;
    world.apply(fs.scan());
    Client from_start;   // joined before the first frame
    Client joined_later; // joins at tick 25 with a keyframe
    for (int tick = 0; tick < 60; ++tick) {
        const auto operations = std::uniform_int_distribution{0, 6}(rng);
        for (int i = 0; i < operations; ++i) {
            fs.mutate();
        }
        world.apply(fs.observe());
        const auto delta = world.take_delta();
        procpolis::test::apply(from_start, delta);
        if (tick == 25) {
            joined_later = client_of(world);
        } else if (tick > 25) {
            procpolis::test::apply(joined_later, delta);
        }

        // 1. All frames from the start give the state. 2. So do a keyframe and the frames after it.
        const auto state = client_of(world);
        REQUIRE(from_start == state);
        REQUIRE((tick < 25 || joined_later == state));
    }
    // And the state is the truth: the same files as a model that scans the result from scratch. A
    // file with several names may stand at another one of them, so only the count is compared.
    model::World fresh;
    fresh.apply(fs.scan());
    CHECK(world.size() == fresh.size());
    // A rescan finds nothing to add or delete.
    world.apply(fs.scan());
    const auto delta = world.take_delta();
    CHECK(delta.changed.empty());
    CHECK(delta.deleted.empty());
}

TEST_CASE("World knows which sockets are open, from the start and from a keyframe") {
    const auto seed = GENERATE(range(1U, 40U));
    CAPTURE(seed);
    std::mt19937 rng{seed};
    const auto pick = [&](std::uint32_t n) { return static_cast<std::uint32_t>(rng() % n); };
    model::World world;
    std::map<std::uint64_t, proto::SocketInfo> truth;           // by inode
    using Sockets = std::map<std::uint32_t, proto::SocketInfo>; // by ID
    const auto follow = [](Sockets& client, const proto::Delta& delta) {
        for (const auto& socket : delta.sockets) {
            client.insert_or_assign(socket.id, socket);
        }
        for (const auto id : delta.closed) {
            REQUIRE(client.erase(id) == 1); // only what it heard of
        }
    };
    const auto by_inode = [](const Sockets& client) {
        std::map<std::uint64_t, proto::SocketInfo> result;
        for (auto socket : client | std::views::values) {
            const auto inode = socket.inode;
            socket.id = 0;
            REQUIRE(result.emplace(inode, socket).second);
        }
        return result;
    };
    Sockets from_start;
    std::optional<Sockets> joined_later;
    for (int step = 0; step < 200; ++step) {
        for (std::uint32_t i = pick(4); i > 0; --i) { // few inodes, so that they are used again
            const std::uint64_t inode = 1 + pick(10);
            if (truth.erase(inode) == 0 || pick(3) == 0) {
                truth[inode] = {.inode = inode,
                                .kind = static_cast<proto::SocketKind>(pick(4)),
                                .state = static_cast<std::uint8_t>(pick(12)),
                                .sent = pick(3)};
            }
        }
        std::vector<proto::SocketInfo> pass;
        for (const auto& socket : truth | std::views::values) {
            pass.insert(pass.begin() + pick(static_cast<std::uint32_t>(pass.size()) + 1), socket);
        }
        if (pick(5) == 0 && !pass.empty()) {
            pass.push_back(pass.front()); // the first one counts
        }
        model::Batch batch;
        batch.sockets = std::move(pass);
        world.apply(std::move(batch));
        if (pick(2) == 0) {
            const auto delta = world.take_delta();
            follow(from_start, delta);
            if (joined_later) {
                follow(*joined_later, delta);
            }
            REQUIRE(by_inode(from_start) == truth);
            const auto snapshot = world.snapshot();
            Sockets now;
            for (const auto& socket : snapshot.sockets) {
                now.emplace(socket.id, socket);
            }
            REQUIRE(now == from_start);
            if (joined_later) {
                REQUIRE(*joined_later == from_start);
            } else if (step > 100) {
                joined_later = now;
            }
            CHECK_FALSE(world.has_changes());
        }
    }
}
