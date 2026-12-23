#include <procpolis/ipc/messages.hpp>

#include "rights.hpp"

#include <catch2/catch_test_macros.hpp>

#include <cstddef>
#include <cstdint>
#include <limits>
#include <optional>
#include <span>
#include <string>
#include <variant>
#include <vector>

using namespace procpolis;

namespace {

model::Entry entry(std::string name, std::uint64_t ino) {
    return {.name = std::move(name),
            .key = {.dev = 1, .ino = ino, .birth_ns = -5},
            .meta = {.kind = proto::EntityKind::File,
                     .attrs = proto::FsAttrs::Immutable | proto::FsAttrs::AppendOnly,
                     .mode = 0100644,
                     .uid = 1,
                     .gid = 2,
                     .links = 3,
                     .size = 4.0,
                     .allocated = 5.0,
                     .mtime = 6.5,
                     .inode = 7.0}};
}

/// A batch with something in every field.
model::Batch full_batch() {
    model::Entry link = entry("link\xff", 11); // not UTF-8
    link.meta.target = "/somewhere";
    link.meta.capabilities = {.permitted = 1, .inheritable = 2, .root_uid = 3, .effective = true};
    link.meta.label = proto::Label::of("system_u:object_r:bin_t:s0");
    link.meta.acl = {.access = {{.tag = proto::AclTag::User, .permissions = 5, .id = 7}},
                     .defaults = {{.tag = proto::AclTag::Mask, .permissions = 4, .id = 0}}};
    link.meta.xattrs = std::string{"user.a\0user.b\0", 14};
    model::Entry script = entry("script", 12); // nothing but its content is special
    script.meta.program =
        proto::ProgramInfo{.kind = proto::ContentKind::Script, .interpreter = "python3"};
    model::Entry program = entry("program", 13);
    program.meta.program =
        proto::ProgramInfo{.kind = proto::ContentKind::Program,
                           .hardening = proto::ElfHardening::Checked | proto::ElfHardening::Pie};
    model::Entry data = entry("data", 14); // looked at, and none of the known kinds
    data.meta.program = proto::ProgramInfo{};
    model::Entry folder = entry("", 1);
    folder.meta.label = proto::Label::of("system_u:object_r:usr_t:s0");
    model::Batch batch;
    batch.roots = {entry("/root", 10)};
    batch.sightings = {{.dir = {.dev = 1, .ino = 10, .birth_ns = 0}, .entry = link},
                       {.dir = {}, .entry = {.name = "x", .key = {}, .meta = {}}, .gone = true}};
    batch.listings = {{.dir = {.dev = 2, .ino = 3, .birth_ns = 4},
                       .meta = std::nullopt,
                       .entries = {entry("a", 1), link, script, program, data}},
                      {.dir = {}, .meta = folder.meta, .unreadable = true, .entries = {}}};
    batch.coverage = proto::Coverage{.scanning = true, .unwatched = 9};
    batch.mounts = {{.id = 1,
                     .parent = 2,
                     .point = "/",
                     .root = "/",
                     .fs_type = "x",
                     .source = "",
                     .options = ""}};
    batch.facts = {{.name = "load",
                    .read_ns = 8,
                    .entries = {{.item = "",
                                 .key = "uptime",
                                 .number = 1.5,
                                 .text = "",
                                 .unit = proto::FactUnit::Seconds}}}};
    batch.processes = model::ProcessPass{
        .read_ns = 99,
        .processes =
            {{.pid = 1,
              .started = 0.5,
              .parent_pid = 0,
              .usage = {.user = 1.0, .system = 2.0, .memory = 3.0, .threads = 4, .state = 'S'},
              .info = proto::ProcessInfo{.flags = proto::ProcessFlags::Hidden,
                                         .name = "init",
                                         .command = std::string{"a\0b\0", 4},
                                         .exe = "/sbin/init",
                                         .cwd = "/",
                                         .root = "/",
                                         .rights = test::some_rights(),
                                         .cgroup = "/a.slice",
                                         .group = 1,
                                         .session = 1,
                                         .terminal = 34816,
                                         .processors = "0-3",
                                         .policy = 1,
                                         .nice = -5,
                                         .realtime_priority = 50},
              .program = model::FileKey{.dev = 1, .ino = 2, .birth_ns = 3},
              .tracer_pid = 2,
              .activity = proto::ProcessActivity{.read = 0,
                                                 .written = 5,
                                                 .yielded = 6,
                                                 .preempted = 7,
                                                 .oom_score = 8,
                                                 .processor = 9,
                                                 .open = {1, 2, 3},
                                                 .memory = {{.inode = 4, .size = 5, .name = "m"}},
                                                 .thread_names = std::string{"a\0b\0", 4},
                                                 .sockets = {11, 12},
                                                 .pipes = {13},
                                                 .major_faults = 3,
                                                 .microphones = {256}},
              .code = model::LoadedCode{.libraries = {{.dev = 1, .ino = 9, .birth_ns = 3}},
                                        .writable = 2}},
             {.pid = 2,
              .started = 1.0,
              .usage = {},
              .info = std::nullopt,
              .program = std::nullopt,
              .tracer_pid = 0}},
        .partial = true,
        .gone = {3, 4}};
    batch.pulses = {
        .starts = {{.program = model::FileKey{.dev = 1, .ino = 2, .birth_ns = 3},
                    .path = "/bin/\xff",
                    .parent_pid = 7},
                   {.program = std::nullopt, .path = "", .parent_pid = 0}},
        .exits = {{.program = model::FileKey{.dev = 4, .ino = 5, .birth_ns = 6},
                   .path = "/bin/a",
                   .pid = 8,
                   .status = -1,
                   .lasted = 0.25},
                  {.program = std::nullopt, .path = "", .pid = 9}},
        .lost = 10,
        .denials = {{.process = 0,
                     .pid = 12,
                     .command = "cat\xff",
                     .permissions = "read write",
                     .target_class = "file",
                     .source = "a:b:c_t:s0",
                     .target = "d:e:f_t:s0",
                     .name = "/etc/shadow",
                     .permissive = true,
                     .from_program = true}},
        .signals =
            {{.pid = 12,
              .command = "cat\xff",
              .number = 15,
              .cause = proto::SignalCause::Process,
              .sender_pid = 13,
              .sender_command = "kill"},
             {.pid = 14, .command = "big", .number = 9, .cause = proto::SignalCause::OutOfMemory}},
        .lost_signals = 4,
        .accesses = {{.file = {.dev = 1, .ino = 2, .birth_ns = 3}, .pid = 12, .written = true}}};
    batch.sockets = {{.inode = 11,
                      .kind = proto::SocketKind::Tcp,
                      .state = 10,
                      .local = std::string(16, '\0'),
                      .local_port = 22,
                      .user = 0,
                      .receive_queue = 1,
                      .send_queue = 128,
                      .rtt = 0},
                     {.inode = 12,
                      .kind = proto::SocketKind::Unix,
                      .state = 1,
                      .path = std::string{"\0@bus\xff", 6},
                      .peer = 99}};
    return batch;
}

/// Decodes a message that has to be valid.
template <typename T>
T received(const proto::Bytes& bytes) {
    auto message = ipc::decode(bytes);
    if (!message) {
        FAIL("the message was refused");
        return {};
    }
    return std::get<T>(std::move(*message));
}

model::Batch round_trip(const model::Batch& batch) {
    return received<model::Batch>(ipc::encode(batch));
}

} // namespace

TEST_CASE("a batch arrives as it was sent") {
    CHECK(round_trip(full_batch()) == full_batch());
    CHECK(round_trip({}) == model::Batch{});
}

TEST_CASE("nothing seen is not the same as nothing there") {
    model::Batch batch;
    batch.mounts.emplace();
    batch.processes.emplace();
    batch.sockets.emplace();
    const auto after = round_trip(batch);
    CHECK(after.mounts.has_value());
    CHECK(after.processes.has_value());
    CHECK(after.sockets.has_value());
}

TEST_CASE("the first message names the schema") {
    const auto hello = received<ipc::Hello>(ipc::encode(ipc::Hello{}));
    CHECK(hello.schema_hash == proto::kSensorSchemaHash);
    CHECK(proto::kSensorSchemaHash != proto::kSchemaHash);
}

TEST_CASE("broken messages are refused") {
    const proto::Bytes good = ipc::encode(full_batch());
    const std::span bytes{good};
    CHECK_FALSE(ipc::decode({}).has_value());
    CHECK_FALSE(ipc::decode(bytes.first(good.size() - 1)).has_value());
    // A message of the other protocol.
    CHECK_FALSE(ipc::decode(proto::encode_hello()).has_value());
    CHECK_FALSE(ipc::decode(proto::encode_keyframe(1, {}).front()).has_value());

    model::Batch impossible = full_batch();
    SECTION("a size that is no number") {
        impossible.listings[0].entries[0].meta.size = std::numeric_limits<double>::quiet_NaN();
    }
    SECTION("a start in infinity") {
        model::ProcessPass pass;
        pass.processes.emplace_back().started = std::numeric_limits<double>::infinity();
        impossible.processes = pass;
    }
    SECTION("a map of IDs that is cut off") {
        auto rights = test::some_rights();
        rights.uid_map.pop_back();
        model::ProcessPass pass;
        pass.processes.emplace_back().info = proto::ProcessInfo{.rights = rights};
        impossible.processes = pass;
    }
    SECTION("a fact that is no number") {
        impossible.facts[0].entries[0].number = std::numeric_limits<double>::quiet_NaN();
    }
    CHECK_FALSE(ipc::decode(ipc::encode(impossible)).has_value());
}

TEST_CASE("a directory may have more files than FlatBuffers expects") {
    model::Batch batch;
    auto& entries = batch.listings.emplace_back().entries;
    entries.resize(1'100'000);
    CHECK(round_trip(batch).listings.at(0).entries.size() == entries.size());
}
