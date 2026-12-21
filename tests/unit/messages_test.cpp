#include <procpolis/proto/messages.hpp>
#include <procpolis/proto/tables.hpp>

#include "rights.hpp"

#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <array>
#include <cstdint>
#include <limits>
#include <optional>
#include <random>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace proto = procpolis::proto;
namespace test = procpolis::test;

namespace {

constexpr std::size_t kLarge = 1U << 20U;

std::span<const std::uint8_t> bytes(const proto::Bytes& b) {
    return {b.data(), b.size()};
}

} // namespace

TEST_CASE("Auth survives an encode/decode round trip") {
    const auto encoded = proto::encode_auth("abc123");
    const auto message = proto::decode(bytes(encoded), proto::kMaxClientMessageBytes);
    REQUIRE(message.has_value());
    const auto* auth = (*message)->body_as_Auth();
    REQUIRE(auth != nullptr);
    REQUIRE(auth->token() != nullptr);
    CHECK(auth->token()->str() == "abc123");
}

TEST_CASE("Hello carries the protocol version and the schema hash") {
    const auto encoded = proto::encode_hello();
    const auto message = proto::decode(bytes(encoded), kLarge);
    REQUIRE(message.has_value());
    const auto* hello = (*message)->body_as_Hello();
    REQUIRE(hello != nullptr);
    CHECK(hello->protocol_version() == proto::kProtocolVersion);
    CHECK(hello->schema_hash() == proto::kSchemaHash);
}

TEST_CASE("A keyframe carries every entity as columns") {
    // Names are bytes: a newline and invalid UTF-8 must survive unchanged.
    constexpr std::string_view kOddName{"odd\n\xff\xfe"};
    proto::Snapshot state;
    auto& entities = state.entities;
    entities.resize(3);
    entities[0] = {.id = 1,
                   .parent = 0,
                   .meta = {.kind = proto::EntityKind::Dir, .mode = 040755},
                   .name = "root"};
    entities[1] = {.id = 2,
                   .parent = 1,
                   .meta = {.kind = proto::EntityKind::File, .mode = 0100644, .size = 4096},
                   .name = ""};
    entities[2] = {.id = 7,
                   .parent = 1,
                   .meta = {.kind = proto::EntityKind::File,
                            .attrs = proto::FsAttrs::MountPoint | proto::FsAttrs::Immutable,
                            .mode = 0100600,
                            .uid = 1001,
                            .gid = 1002,
                            .links = 3,
                            .size = 1e12,
                            .allocated = 512,
                            .mtime = 1.5,
                            .inode = 99,
                            .target = "../\xff",
                            .capabilities = {.permitted = 1ULL << 40U,
                                             .inheritable = 2,
                                             .root_uid = 1000,
                                             .effective = true}},
                   .name = kOddName};
    const auto chunks = proto::encode_keyframe(42, state);
    REQUIRE(chunks.size() == 1);
    const auto message = proto::decode(bytes(chunks[0]), kLarge);
    REQUIRE(message.has_value());

    const auto* frame = (*message)->body_as_Frame();
    REQUIRE(frame != nullptr);
    CHECK(frame->tick() == 42);
    CHECK(proto::FrameFlags{frame->flags()} ==
          (proto::FrameFlags::Keyframe | proto::FrameFlags::KeyframeEnd));

    const auto* fs = frame->fs_creates();
    REQUIRE(fs != nullptr);
    REQUIRE(fs->ids()->size() == 3);
    REQUIRE(fs->name_offsets()->size() == 4);
    CHECK(fs->ids()->Get(2) == 7);
    CHECK(fs->parents()->Get(1) == 1);
    CHECK(fs->kinds()->Get(0) == proto::EntityKind::Dir);
    CHECK(fs->sizes()->Get(2) == 1e12);
    CHECK(fs->modes()->Get(0) == 040755);
    CHECK(fs->uids()->Get(2) == 1001);
    CHECK(fs->gids()->Get(2) == 1002);
    CHECK(fs->links()->Get(2) == 3);
    CHECK(fs->allocated()->Get(2) == 512);
    CHECK(fs->mtimes()->Get(2) == 1.5);
    CHECK(fs->inodes()->Get(2) == 99);
    CHECK(fs->attrs()->Get(2) == (proto::FsAttrs::MountPoint | proto::FsAttrs::Immutable));
    CHECK(std::ranges::equal(*fs->target_offsets(), std::array{0, 0, 0, 4}));
    CHECK(std::ranges::equal(*fs->targets(), std::array{'.' + 0, '.' + 0, '/' + 0, 0xff}));
    REQUIRE(fs->capabilities() != nullptr);
    REQUIRE(fs->capabilities()->size() == 1); // only where there are any
    CHECK(fs->capabilities()->Get(0)->id() == 7);
    CHECK(fs->capabilities()->Get(0)->permitted() == 1ULL << 40U);
    CHECK(fs->capabilities()->Get(0)->inheritable() == 2);
    CHECK(fs->capabilities()->Get(0)->root_uid() == 1000);
    CHECK(fs->capabilities()->Get(0)->effective());

    const auto name = [&](unsigned i) {
        const auto begin = fs->name_offsets()->Get(i);
        const auto end = fs->name_offsets()->Get(i + 1);
        const auto* data = reinterpret_cast<const char*>(fs->names()->data()); // NOLINT
        return std::string_view{data + begin, end - begin};                    // NOLINT
    };
    CHECK(name(0) == "root");
    CHECK(name(1).empty());
    CHECK(name(2) == kOddName);
}

TEST_CASE("A large keyframe is split into chunks that together hold every entity") {
    const std::string name(255, 'n'); // the longest name Linux allows
    proto::Snapshot state;
    auto& entities = state.entities;
    entities.resize(10'000);
    for (std::uint32_t i = 0; i < entities.size(); ++i) {
        entities[i].id = i + 1;
        entities[i].name = name;
        // Everything that counts towards the size of a chunk besides the fixed columns.
        entities[i].meta.target = std::string(i % 500, 't');
        entities[i].meta.capabilities.permitted = i % 2;
    }
    const auto chunks = proto::encode_keyframe(1, state);
    REQUIRE(chunks.size() > 1);

    std::uint32_t next_id = 1;
    for (const auto& chunk : chunks) {
        CHECK(chunk.size() <= proto::kMaxKeyframeChunkBytes);
        const auto message = proto::decode(bytes(chunk), proto::kMaxKeyframeChunkBytes);
        REQUIRE(message.has_value());
        const auto* frame = (*message)->body_as_Frame();
        REQUIRE(frame != nullptr);
        const bool last = &chunk == &chunks.back();
        CHECK(proto::FrameFlags{frame->flags()} ==
              (last ? proto::FrameFlags::Keyframe | proto::FrameFlags::KeyframeEnd
                    : proto::FrameFlags::Keyframe));
        for (const auto id : *frame->fs_creates()->ids()) {
            CHECK(id == next_id++);
        }
    }
    CHECK(next_id == entities.size() + 1);
}

TEST_CASE("An empty world still gives a complete keyframe") {
    const auto chunks = proto::encode_keyframe(0, {});
    REQUIRE(chunks.size() == 1);
    const auto message = proto::decode(bytes(chunks[0]), kLarge);
    REQUIRE(message.has_value());
    CHECK(proto::FrameFlags{(*message)->body_as_Frame()->flags()} ==
          (proto::FrameFlags::Keyframe | proto::FrameFlags::KeyframeEnd));
}

TEST_CASE("encode_delta carries changes, deletes and coverage, and no keyframe flag") {
    proto::Delta delta;
    delta.deleted = {3, 4};
    auto encoded = proto::encode_delta(9, delta);
    auto message = proto::decode(bytes(encoded), kLarge);
    REQUIRE(message.has_value());
    const auto* frame = (*message)->body_as_Frame();
    REQUIRE(frame != nullptr);
    CHECK(frame->tick() == 9);
    CHECK(frame->flags() == 0);
    REQUIRE(frame->fs_deletes() != nullptr);
    CHECK(frame->fs_deletes()->size() == 2);
    CHECK(frame->fs_deletes()->Get(1) == 4);
    CHECK(frame->fs_coverage() == nullptr); // unchanged
    // An empty column of doubles would be misaligned, and browsers reject that.
    CHECK(frame->fs_creates() == nullptr);

    delta.changed.push_back({.id = 5, .parent = 1, .meta = {}, .name = "new"});
    delta.coverage = proto::Coverage{.scanning = false, .unwatched = 12};
    encoded = proto::encode_delta(10, delta);
    message = proto::decode(bytes(encoded), kLarge);
    REQUIRE(message.has_value());
    frame = (*message)->body_as_Frame();
    REQUIRE(frame->fs_creates() != nullptr);
    CHECK(frame->fs_creates()->ids()->Get(0) == 5);
    REQUIRE(frame->fs_coverage() != nullptr);
    CHECK(frame->fs_coverage()->unwatched() == 12);
}

TEST_CASE("The mount table travels in keyframes and deltas") {
    proto::Snapshot state;
    state.mounts = {{.id = 5,
                     .parent = 1,
                     .point = "/mnt/\xff",
                     .root = "/sub",
                     .fs_type = "btrfs",
                     .source = "",
                     .options = "rw,nosuid",
                     .read_only = true,
                     .total = 1e12,
                     .free = 2e11,
                     .available = 1e11,
                     .fs_read_only = true}};
    proto::Delta delta;
    delta.mounts = state.mounts;
    const auto chunks = proto::encode_keyframe(1, state);
    REQUIRE(chunks.size() == 1);
    for (const auto& encoded : {chunks[0], proto::encode_delta(2, delta)}) {
        const auto message = proto::decode(bytes(encoded), kLarge);
        REQUIRE(message.has_value());
        const auto* table = (*message)->body_as_Frame()->mounts();
        REQUIRE(table != nullptr);
        REQUIRE(table->size() == 1);
        const auto* mount = table->Get(0);
        CHECK(mount->id() == 5);
        CHECK(std::ranges::equal(*mount->point(), std::string_view{"/mnt/\xff"}, {}, {},
                                 [](char c) { return static_cast<std::uint8_t>(c); }));
        CHECK(mount->source()->empty());
        CHECK(mount->read_only());
        CHECK(mount->total() == 1e12);
        CHECK(mount->free() == 2e11);
        CHECK(mount->available() == 1e11);
        CHECK(mount->fs_read_only());
    }
}

namespace {

/// Reads an encoded frame back. Fails the test if it is malformed.
proto::FrameContent content_of(const proto::Bytes& encoded) {
    const auto message = proto::decode(bytes(encoded), kLarge);
    REQUIRE(message.has_value());
    REQUIRE((*message)->body_as_Frame() != nullptr);
    const auto content = proto::read_frame(*(*message)->body_as_Frame());
    REQUIRE(content.has_value());
    return content.value_or(proto::FrameContent{});
}

} // namespace

TEST_CASE("read_frame returns what encode_delta was given") {
    std::mt19937 rng{7}; // NOLINT(bugprone-random-generator-seed): reproducible on purpose
    const auto pick = [&](std::uint32_t n) { return static_cast<std::uint32_t>(rng() % n); };
    const auto random_text = [&] {
        std::string text(pick(20), ' ');
        for (char& c : text) {
            c = static_cast<char>(pick(256));
        }
        return text;
    };
    for (std::uint64_t round = 0; round < 200; ++round) {
        std::vector<std::string> names(pick(6)); // often none
        proto::Delta delta;
        for (auto& name : names) {
            name = random_text();
            proto::FsMeta meta{.kind = proto::EntityKind{static_cast<std::uint8_t>(pick(3))},
                               .attrs = proto::FsAttrs{static_cast<std::uint16_t>(pick(32))},
                               .mode = pick(1U << 16U),
                               .uid = pick(2000),
                               .gid = pick(2000),
                               .links = pick(5),
                               .size = static_cast<double>(rng()) * 1e6,
                               .allocated = static_cast<double>(rng()),
                               .mtime = static_cast<double>(rng()) / 3 - 1e9,
                               .inode = static_cast<double>(rng())};
            if (pick(2) == 0) {
                meta.target = random_text();
            }
            if (pick(3) == 0) {
                meta.capabilities = {.permitted = std::uint64_t{rng()} << 20U,
                                     .inheritable = rng(),
                                     .root_uid = pick(2),
                                     .effective = pick(2) == 0};
            }
            meta.label = proto::Label::of(std::array{"", "a_t", "b_t"}.at(pick(3)));
            const auto acl_entries = [&] {
                std::vector<proto::Acl::Entry> entries(pick(3));
                for (auto& entry : entries) {
                    entry = {.tag = proto::AclTag{static_cast<std::uint8_t>(1U << pick(6))},
                             .permissions = static_cast<std::uint8_t>(pick(8)),
                             .id = static_cast<std::uint32_t>(rng())};
                }
                return entries;
            };
            meta.acl = {.access = acl_entries(), .defaults = acl_entries()};
            if (pick(3) == 0) {
                meta.xattrs = random_text();
            }
            if (pick(3) == 0) {
                meta.program = proto::ProgramInfo{.kind = static_cast<proto::ContentKind>(pick(5)),
                                                  .interpreter = random_text()};
            }
            const auto id = static_cast<std::uint32_t>(delta.changed.size() + 1);
            delta.changed.push_back(
                {.id = id, .parent = pick(100), .meta = std::move(meta), .name = name});
        }
        for (std::uint32_t i = pick(4); i > 0; --i) {
            delta.deleted.push_back(100 + i);
        }
        if (pick(2) == 0) {
            delta.coverage = {.scanning = pick(2) == 0, .unwatched = pick(9)};
        }
        if (pick(2) == 0) {
            delta.mounts = {{.id = pick(99),
                             .parent = pick(99),
                             .point = random_text(),
                             .root = random_text(),
                             .fs_type = random_text(),
                             .source = random_text(),
                             .options = random_text(),
                             .read_only = pick(2) == 0,
                             .total = static_cast<double>(rng()),
                             .free = static_cast<double>(rng()),
                             .available = static_cast<double>(rng()),
                             .fs_read_only = pick(2) == 0}};
        }
        for (std::uint32_t i = pick(3); i > 0; --i) {
            proto::Facts facts{.name = std::to_string(i), .read_ns = rng(), .entries = {}};
            for (std::uint32_t n = pick(5); n > 0; --n) {
                // Often the same item as before, which is then written only once.
                facts.entries.push_back(
                    {.item = pick(2) == 0 || facts.entries.empty() ? random_text()
                                                                   : facts.entries.back().item,
                     .key = std::to_string(pick(5)),
                     .number = static_cast<double>(rng()) / 3,
                     .text = pick(2) == 0 ? random_text() : "",
                     .unit = proto::FactUnit{static_cast<std::uint8_t>(pick(11))},
                     .counter = pick(2) == 0});
            }
            delta.facts.push_back(std::move(facts));
        }
        for (std::uint32_t i = pick(4); i > 0; --i) {
            delta.processes.push_back(
                {.id = i,
                 .parent = pick(9),
                 .program = pick(9),
                 .pid = pick(1U << 22U),
                 .started = static_cast<double>(rng()) / 100,
                 .info = {.flags = proto::ProcessFlags{static_cast<std::uint16_t>(pick(8))},
                          .name = random_text(),
                          .command = random_text(),
                          .exe = random_text(),
                          .cwd = random_text(),
                          .root = random_text(),
                          .rights =
                              pick(2) == 0 ? std::optional{test::some_rights()} : std::nullopt,
                          .cgroup = random_text(),
                          .group = pick(9),
                          .session = pick(9),
                          .terminal = pick(9),
                          .processors = random_text(),
                          .policy = static_cast<std::uint8_t>(pick(8)),
                          .nice = static_cast<std::int8_t>(static_cast<int>(pick(40)) - 20),
                          .realtime_priority = static_cast<std::uint8_t>(pick(100))},
                 .tracer = pick(9),
                 .libraries = {pick(9), pick(99)},
                 .writable_code = pick(3)});
        }
        for (std::uint32_t i = pick(4); i > 0; --i) {
            proto::ProcessActivity activity{.id = i,
                                            .read_ns = rng(),
                                            .yielded = static_cast<double>(rng()),
                                            .preempted = static_cast<double>(rng()),
                                            .oom_score = pick(1000),
                                            .processor = pick(16),
                                            .thread_names = random_text()};
            if (pick(2) == 0) { // 0 is not the same as unknown
                activity.read = pick(2);
                activity.written = pick(2);
                activity.open = {pick(9), 0, pick(9)};
                activity.memory = {{.inode = rng(), .size = 4096, .name = random_text()}};
                activity.sockets = {rng(), rng()};
                activity.pipes = {rng()};
                activity.inputs = {pick(32)};
                activity.bpf_programs = {{.id = pick(1000), .kind = pick(32)}};
                activity.bpf_maps = pick(9);
                activity.virtual_machines = pick(3);
                activity.virtual_processors = pick(17);
                activity.gpu_time = pick(1000) / 8.0;
                activity.gpu_memory = pick(1U << 30U);
                activity.minor_faults = pick(1000);
                activity.major_faults = pick(10);
                activity.waited = pick(1000) / 8.0;
                activity.own_memory = pick(1U << 30U);
                activity.file_memory = pick(1U << 30U);
                activity.shared_memory = pick(1U << 30U);
                activity.stack = pick(1U << 20U);
                activity.code = pick(1U << 20U);
                activity.library_code = pick(1U << 20U);
                activity.cameras = {pick(8)};
                activity.microphones = {pick(1024)};
            }
            delta.activities.push_back(std::move(activity));
        }
        for (std::uint32_t i = pick(3); i > 0; --i) {
            delta.ended.push_back(pick(1U << 31U));
        }
        if (pick(2) == 0) {
            auto& usage = delta.usage.emplace(proto::UsagePass{.read_ns = rng(), .entries = {}});
            for (std::uint32_t i = pick(4); i > 0; --i) {
                usage.entries.push_back({.id = pick(1U << 31U),
                                         .usage = {.user = static_cast<double>(rng()) / 100,
                                                   .system = static_cast<double>(rng()) / 100,
                                                   .memory = static_cast<double>(rng()) * 4096,
                                                   .threads = pick(999),
                                                   .state = "RSDZT"[pick(5)]}});
            }
        }
        for (std::uint32_t i = pick(4); i > 0; --i) {
            delta.happened.starts.push_back(
                {.program = pick(9), .path = random_text(), .parent = pick(9)});
            delta.happened.ends.push_back({.program = pick(9),
                                           .path = random_text(),
                                           .process = pick(9),
                                           .status = static_cast<std::int32_t>(rng()),
                                           .lasted = static_cast<double>(rng()) / 1e6});
        }
        delta.happened.lost = pick(3);
        for (std::uint32_t i = pick(3); i > 0; --i) {
            delta.happened.denials.push_back({.process = pick(9),
                                              .pid = pick(100000),
                                              .command = random_text(),
                                              .permissions = random_text(),
                                              .target_class = random_text(),
                                              .source = random_text(),
                                              .target = random_text(),
                                              .name = random_text(),
                                              .permissive = pick(2) == 0,
                                              .from_program = pick(2) == 0});
        }
        delta.happened.lost_signals = pick(3);
        for (std::uint32_t i = pick(3); i > 0; --i) {
            delta.happened.signals.push_back({.process = pick(9),
                                              .pid = pick(100000),
                                              .command = random_text(),
                                              .program = pick(9),
                                              .number = pick(65),
                                              .cause = static_cast<proto::SignalCause>(pick(3)),
                                              .sender = pick(9),
                                              .sender_pid = pick(100000),
                                              .sender_command = random_text()});
            delta.happened.accesses.push_back(
                {.file = pick(9), .process = pick(9), .written = pick(2) == 0});
        }
        for (std::uint32_t i = pick(4); i > 0; --i) {
            const std::size_t length = std::array<std::size_t, 3>{0, 4, 16}.at(pick(3));
            delta.sockets.push_back({.id = pick(1U << 31U),
                                     .inode = rng(),
                                     .kind = static_cast<proto::SocketKind>(pick(4)),
                                     .state = static_cast<std::uint8_t>(pick(12)),
                                     .local = std::string(length, '\x7f'),
                                     .local_port = static_cast<std::uint16_t>(pick(65536)),
                                     .remote = std::string(length, '\0'),
                                     .remote_port = static_cast<std::uint16_t>(pick(65536)),
                                     .path = length == 0 ? random_text() : "",
                                     .peer = rng(),
                                     .user = pick(70000),
                                     .receive_queue = pick(9),
                                     .send_queue = pick(9),
                                     .rtt = pick(100000),
                                     .retransmits = pick(9),
                                     .sent = rng(),
                                     .received = rng()});
            delta.closed.push_back(pick(1U << 31U));
        }
        const auto encoded = proto::encode_delta(round, delta);
        const auto content = content_of(encoded);
        CHECK(content.tick == round);
        CHECK(content.flags == proto::FrameFlags{});
        CHECK(content.wall_ns > 1'000'000'000'000'000'000);
        CHECK(content.delta == delta);
        // All messages of a recording are aligned when it is mapped into memory (ADR 0014).
        CHECK(encoded.size() % 8 == 0);
    }
    CHECK(proto::encode_hello().size() % 8 == 0);
}

namespace {

/// Two entities, with columns the test may break or leave out.
struct Columns {
    std::vector<std::uint32_t> ids{1, 2};
    std::vector<std::uint32_t> parents{0, 1};
    std::vector<std::uint32_t> name_offsets{0, 4, 9};
    std::vector<std::uint8_t> names{'r', 'o', 'o', 't', 'f', 'i', 'l', 'e', '1'};
    std::vector<std::uint32_t> target_offsets{0, 0, 1};
    std::vector<std::uint8_t> targets{'x'};
    std::optional<std::vector<std::uint32_t>> uids{{5, 6}};
    bool with_targets{true};
    std::vector<std::uint16_t> labels{0, 1};
    std::vector<std::uint32_t> label_offsets{0, 5};
    std::vector<std::uint8_t> label_names{'b', 'i', 'n', '_', 't'};

    [[nodiscard]] proto::Bytes encode() const {
        flatbuffers::FlatBufferBuilder fbb;
        const auto creates = proto::CreateFsCreatesDirect(
            fbb, &ids, &parents, nullptr, nullptr, nullptr, &name_offsets, &names,
            uids ? &*uids : nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
            with_targets ? &target_offsets : nullptr, with_targets ? &targets : nullptr, nullptr,
            &labels, &label_offsets, &label_names);
        const auto frame = proto::CreateFrame(fbb, 1, 0, 0, 0, creates);
        proto::FinishSizePrefixedMessageBuffer(
            fbb, proto::CreateMessage(fbb, proto::Body::Frame, frame.Union()));
        const auto span = fbb.GetBufferSpan();
        return {span.begin(), span.end()};
    }

    [[nodiscard]] bool is_accepted() const {
        const auto encoded = encode();
        const auto message = proto::decode(bytes(encoded), kLarge);
        REQUIRE(message.has_value()); // the Verifier has no objections to any of this
        return proto::read_frame(*(*message)->body_as_Frame()).has_value();
    }
};

} // namespace

TEST_CASE("read_frame reads columns that are missing as zeros") {
    Columns columns;
    columns.uids.reset();
    columns.with_targets = false;
    columns.labels = {0, 0};
    const auto encoded = columns.encode();
    const auto content = content_of(encoded);
    REQUIRE(content.delta.changed.size() == 2);
    const auto& file = content.delta.changed[1];
    CHECK(file.name == "file1");
    CHECK(file.parent == 1);
    CHECK(file.meta == proto::FsMeta{});
}

TEST_CASE("read_frame rejects columns that don't fit together") {
    CHECK(Columns{}.is_accepted());
    const auto rejected = [](auto change) {
        Columns columns;
        change(columns);
        return !columns.is_accepted();
    };
    CHECK(rejected([](Columns& c) { c.parents = {0}; }));              // one short
    CHECK(rejected([](Columns& c) { c.uids = {{1, 2, 3}}; }));         // one too many
    CHECK(rejected([](Columns& c) { c.name_offsets = {0, 4}; }));      // one offset short
    CHECK(rejected([](Columns& c) { c.name_offsets = {1, 4, 9}; }));   // does not start at 0
    CHECK(rejected([](Columns& c) { c.name_offsets = {0, 9, 4}; }));   // decreasing
    CHECK(rejected([](Columns& c) { c.name_offsets = {0, 4, 99}; }));  // past the end
    CHECK(rejected([](Columns& c) { c.name_offsets = {0, 4, 8}; }));   // not all bytes
    CHECK(rejected([](Columns& c) { c.name_offsets = {}; }));          // present, but empty
    CHECK(rejected([](Columns& c) { c.target_offsets = {0, 2, 1}; })); // decreasing
    CHECK(rejected([](Columns& c) { c.labels = {0, 2}; }));            // beyond the dictionary
    CHECK(rejected([](Columns& c) { c.labels = {1}; }));               // one short
    CHECK(rejected([](Columns& c) { c.label_offsets = {0, 6}; }));     // past the end
    CHECK(rejected([](Columns& c) { c.label_offsets = {}; }));         // present, but empty
}

TEST_CASE("Files that share a label share one copy of it in a message") {
    const auto bin = proto::Label::of("system_u:object_r:bin_t:s0");
    proto::Delta delta;
    for (std::uint32_t id = 1; id <= 3; ++id) {
        delta.changed.push_back({.id = id,
                                 .parent = 0,
                                 .meta = {.label = id == 2 ? proto::Label{} : bin},
                                 .name = "f"});
    }
    const auto encoded = proto::encode_delta(1, delta);
    const auto message = proto::decode(bytes(encoded), kLarge);
    REQUIRE(message.has_value());
    const auto* fs = (*message)->body_as_Frame()->fs_creates();
    CHECK(std::ranges::equal(*fs->labels(), std::array{1, 0, 1}));
    CHECK(std::ranges::equal(*fs->label_offsets(), std::array{0, 26}));
    const auto content = content_of(encoded);
    CHECK(content.delta.changed[0].meta.label == bin);
    CHECK(content.delta.changed[1].meta.label.empty());
}

TEST_CASE("read_frame rejects an ACL entry that no ACL has") {
    const auto is_accepted = [](proto::Acl::Entry entry) {
        proto::Delta delta;
        delta.changed = {{.id = 1, .parent = 0, .meta = {.acl = {.access = {entry}}}, .name = ""}};
        const auto encoded = proto::encode_delta(1, delta);
        const auto message = proto::decode(bytes(encoded), kLarge);
        REQUIRE(message.has_value());
        return proto::read_frame(*(*message)->body_as_Frame()).has_value();
    };
    CHECK(is_accepted({.tag = proto::AclTag::User, .permissions = 7, .id = 1000}));
    CHECK_FALSE(is_accepted({.tag = proto::AclTag::Unknown, .permissions = 4, .id = 0}));
    CHECK_FALSE(is_accepted({.tag = proto::AclTag{3}, .permissions = 4, .id = 0}));
    CHECK_FALSE(is_accepted({.tag = proto::AclTag{64}, .permissions = 4, .id = 0}));
    CHECK_FALSE(is_accepted({.tag = proto::AclTag::Other, .permissions = 8, .id = 0}));
}

TEST_CASE("read_frame rejects an address that no address family has") {
    proto::Delta delta;
    delta.sockets = {{.id = 1, .local = "12345"}};
    const auto encoded = proto::encode_delta(1, delta);
    const auto message = proto::decode(bytes(encoded), kLarge);
    REQUIRE(message.has_value());
    CHECK_FALSE(proto::read_frame(*(*message)->body_as_Frame()).has_value());
}

TEST_CASE("read_frame rejects facts whose number is none") {
    const auto is_accepted = [](double number) {
        proto::Delta delta;
        delta.facts = {{.name = "g",
                        .read_ns = 1,
                        .entries = {{.item = "", .key = "k", .number = number, .text = ""}}}};
        const auto encoded = proto::encode_delta(1, delta);
        const auto message = proto::decode(bytes(encoded), kLarge);
        REQUIRE(message.has_value());
        return proto::read_frame(*(*message)->body_as_Frame()).has_value();
    };
    CHECK(is_accepted(-1.5));
    CHECK_FALSE(is_accepted(std::numeric_limits<double>::quiet_NaN()));
    CHECK_FALSE(is_accepted(std::numeric_limits<double>::infinity()));
}

TEST_CASE("read_frame rejects processes with numbers that are none") {
    const auto is_accepted = [](double started, proto::Usage usage,
                                const proto::ProcessActivity& activity = {}) {
        proto::Delta delta;
        delta.processes = {{.id = 1, .started = started, .info = {}}};
        delta.activities = {activity};
        delta.usage = {.read_ns = 1, .entries = {{.id = 1, .usage = usage}}};
        const auto encoded = proto::encode_delta(1, delta);
        const auto message = proto::decode(bytes(encoded), kLarge);
        REQUIRE(message.has_value());
        return proto::read_frame(*(*message)->body_as_Frame()).has_value();
    };
    constexpr double kNone = std::numeric_limits<double>::quiet_NaN();
    CHECK(is_accepted(1, {}));
    CHECK_FALSE(is_accepted(kNone, {}));
    CHECK_FALSE(is_accepted(1, {.user = kNone}));
    CHECK_FALSE(is_accepted(1, {.system = kNone}));
    CHECK_FALSE(is_accepted(1, {}, {.read = kNone}));
    CHECK_FALSE(is_accepted(1, {}, {.yielded = kNone}));
    CHECK_FALSE(is_accepted(1, {}, {.memory = {{.inode = 1, .size = kNone, .name = ""}}}));
    CHECK_FALSE(is_accepted(1, {.memory = std::numeric_limits<double>::infinity()}));
}

TEST_CASE("Rights without the IDs of the user are rejected, not taken for those of root") {
    flatbuffers::FlatBufferBuilder fbb;
    const std::vector<std::uint32_t> four{1, 2, 3, 4};
    const std::vector<std::uint32_t> three{1, 2, 3};
    const auto is_accepted = [&](const auto* uids, const auto* gids, const auto* namespaces) {
        fbb.Clear();
        fbb.Finish(proto::CreateRightsDirect(fbb, uids, gids, nullptr, 0, 0, 0, 0, 0, false,
                                             proto::SeccompMode::None, 0, nullptr, namespaces));
        return proto::read_rights(*flatbuffers::GetRoot<proto::Rights>(fbb.GetBufferPointer()))
            .has_value();
    };
    const std::vector<std::uint32_t>* none = nullptr;
    CHECK(is_accepted(&four, &four, none));
    CHECK_FALSE(is_accepted(none, &four, none));
    CHECK_FALSE(is_accepted(&four, none, none));
    CHECK_FALSE(is_accepted(&three, &four, none));
    CHECK_FALSE(is_accepted(&four, &four, &three));
}

TEST_CASE("read_frame rejects usage columns of different lengths") {
    const std::vector<std::uint32_t> ids{1, 2};
    const std::vector<std::uint32_t> threads{1};
    flatbuffers::FlatBufferBuilder fbb;
    const auto stats =
        proto::CreateProcessStatsDirect(fbb, 1, &ids, nullptr, nullptr, nullptr, &threads);
    const auto frame = proto::CreateFrame(fbb, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, stats);
    proto::FinishSizePrefixedMessageBuffer(
        fbb, proto::CreateMessage(fbb, proto::Body::Frame, frame.Union()));
    const auto message = proto::decode(fbb.GetBufferSpan(), kLarge);
    REQUIRE(message.has_value());
    CHECK_FALSE(proto::read_frame(*(*message)->body_as_Frame()).has_value());
}

TEST_CASE("A keyframe with many long command lines is split as well") {
    proto::Snapshot state;
    state.usage.emplace();
    for (std::uint32_t i = 1; i <= 1000; ++i) {
        state.processes.push_back({.id = i, .info = {.command = std::string(4096, 'x')}});
        state.usage->entries.push_back({.id = i, .usage = {}});
    }
    const auto chunks = proto::encode_keyframe(1, state);
    CHECK(chunks.size() > 4);
    std::size_t processes = 0;
    for (const auto& chunk : chunks) {
        CHECK(chunk.size() <= proto::kMaxKeyframeChunkBytes);
        processes += content_of(chunk).delta.processes.size();
    }
    CHECK(processes == 1000);
    CHECK(content_of(chunks.back()).delta.usage == state.usage); // after those it is about
}

TEST_CASE("read_frame rejects misaligned columns, which the Verifier lets through") {
    // Passes integers off as a column with one double: its length, then the two halves of 0.0.
    // Vectors are built back to front, so a fourth integer moves the double by 4 bytes.
    const auto is_accepted = [](const std::vector<std::uint32_t>& integers) {
        flatbuffers::FlatBufferBuilder fbb;
        const auto disguised = fbb.CreateVector(integers);
        const flatbuffers::Offset<flatbuffers::Vector<double>> sizes{
            disguised.o - static_cast<flatbuffers::uoffset_t>(sizeof(std::uint32_t))};
        const auto ids = fbb.CreateVector(std::vector<std::uint32_t>{1});
        proto::FsCreatesBuilder creates{fbb};
        creates.add_ids(ids);
        creates.add_sizes(sizes);
        const auto frame = proto::CreateFrame(fbb, 1, 0, 0, 0, creates.Finish());
        proto::FinishSizePrefixedMessageBuffer(
            fbb, proto::CreateMessage(fbb, proto::Body::Frame, frame.Union()));
        const auto message = proto::decode(fbb.GetBufferSpan(), kLarge);
        REQUIRE(message.has_value());
        return proto::read_frame(*(*message)->body_as_Frame()).has_value();
    };
    CHECK(is_accepted({1, 0, 0}));
    CHECK_FALSE(is_accepted({1, 0, 0, 0}));
}

TEST_CASE("read_frame rejects misaligned inodes of sockets and pipes") {
    // The same trick for a vector of 64-bit inodes in an activity. Found by the fuzzer.
    const auto is_accepted = [](const std::vector<std::uint32_t>& integers, bool as_pipes) {
        flatbuffers::FlatBufferBuilder fbb;
        const auto disguised = fbb.CreateVector(integers);
        const flatbuffers::Offset<flatbuffers::Vector<std::uint64_t>> inodes{
            disguised.o - static_cast<flatbuffers::uoffset_t>(sizeof(std::uint32_t))};
        proto::ActivityBuilder activity{fbb};
        if (as_pipes) {
            activity.add_pipes(inodes);
        } else {
            activity.add_sockets(inodes);
        }
        const auto activities = fbb.CreateVector(std::vector{activity.Finish()});
        proto::FrameBuilder frame{fbb};
        frame.add_activities(activities);
        const auto finished = frame.Finish();
        proto::FinishSizePrefixedMessageBuffer(
            fbb, proto::CreateMessage(fbb, proto::Body::Frame, finished.Union()));
        const auto message = proto::decode(fbb.GetBufferSpan(), kLarge);
        REQUIRE(message.has_value());
        return proto::read_frame(*(*message)->body_as_Frame()).has_value();
    };
    for (const bool as_pipes : {false, true}) {
        CHECK(is_accepted({1, 0, 0}, as_pipes));
        CHECK_FALSE(is_accepted({1, 0, 0, 0}, as_pipes));
    }
}

TEST_CASE("decode rejects hostile input") {
    const auto good = proto::encode_auth("token");

    SECTION("too small") {
        const std::array<std::uint8_t, 7> tiny{};
        CHECK(proto::decode(tiny, 4096).error() == proto::DecodeError::TooSmall);
    }
    SECTION("larger than the caller allows") {
        CHECK(proto::decode(bytes(good), good.size() - 1).error() == proto::DecodeError::TooLarge);
    }
    SECTION("truncated") {
        const auto cut = bytes(good).first(good.size() - 4);
        CHECK(proto::decode(cut, 4096).error() == proto::DecodeError::SizeMismatch);
    }
    SECTION("trailing bytes") {
        auto longer = good;
        longer.push_back(0);
        CHECK(proto::decode(bytes(longer), 4096).error() == proto::DecodeError::SizeMismatch);
    }
    SECTION("wrong file identifier") {
        auto bad = good;
        // Layout: [size prefix: 4][root offset: 4][identifier: 4]...
        bad[8] = 'X';
        CHECK(proto::decode(bytes(bad), 4096).error() == proto::DecodeError::Invalid);
    }
    SECTION("root offset pointing outside the buffer") {
        auto bad = good;
        bad[4] = 0xff;
        bad[5] = 0xff;
        CHECK(proto::decode(bytes(bad), 4096).error() == proto::DecodeError::Invalid);
    }
}

TEST_CASE("decode never accepts random bytes with a valid prefix and never crashes") {
    // A cheap, deterministic cousin of the fuzz target: random bodies behind a correct size
    // prefix and file identifier, so they reach the Verifier.
    std::mt19937 rng{12345}; // NOLINT(bugprone-random-generator-seed): reproducible on purpose
    std::uniform_int_distribution<unsigned> byte{0, 255};
    std::uniform_int_distribution<std::size_t> length{12, 512};
    for (int round = 0; round < 2000; ++round) {
        std::vector<std::uint8_t> data(length(rng));
        for (auto& b : data) {
            b = static_cast<std::uint8_t>(byte(rng));
        }
        const auto body = static_cast<std::uint32_t>(data.size() - 4);
        data[0] = static_cast<std::uint8_t>(body & 0xffU);
        data[1] = static_cast<std::uint8_t>((body >> 8U) & 0xffU);
        data[2] = 0;
        data[3] = 0;
        data[8] = 'P';
        data[9] = 'P';
        data[10] = 'O';
        data[11] = 'L';
        const auto result = proto::decode(data, 4096);
        if (result) {
            // If the Verifier accepts it, reading it must be safe; touch the union.
            (void)(*result)->body_type();
        }
    }
    SUCCEED();
}
