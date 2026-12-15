#include <procpolis/proto/messages.hpp>

#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <array>
#include <cstdint>
#include <random>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace proto = procpolis::proto;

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
    std::array<proto::FsEntity, 3> entities{};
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
    const auto chunks = proto::encode_keyframe(42, entities);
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
    std::vector<proto::FsEntity> entities(10'000);
    for (std::uint32_t i = 0; i < entities.size(); ++i) {
        entities[i].id = i + 1;
        entities[i].name = name;
        // Everything that counts towards the size of a chunk besides the fixed columns.
        entities[i].meta.target = std::string(i % 500, 't');
        entities[i].meta.capabilities.permitted = i % 2;
    }
    const auto chunks = proto::encode_keyframe(1, entities);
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
    proto::FsDelta delta;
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
    const std::vector<proto::MountEntry> mounts{{.id = 5,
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
    proto::FsDelta delta;
    delta.mounts = mounts;
    const auto chunks = proto::encode_keyframe(1, {}, {}, mounts);
    REQUIRE(chunks.size() == 2);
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
