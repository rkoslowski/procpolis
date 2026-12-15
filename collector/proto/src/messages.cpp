#include <procpolis/proto/messages.hpp>

#include <algorithm>
#include <chrono>
#include <limits>
#include <stdexcept>

namespace procpolis::proto {

namespace {

Bytes finish(flatbuffers::FlatBufferBuilder& fbb, flatbuffers::Offset<Message> message) {
    // Size-prefixed: the same bytes work on the wire and appended to a recording (ADR 0004).
    FinishSizePrefixedMessageBuffer(fbb, message);
    const auto span = fbb.GetBufferSpan();
    return {span.begin(), span.end()};
}

std::uint64_t mono_ns() {
    const auto since_boot = std::chrono::steady_clock::now().time_since_epoch();
    return static_cast<std::uint64_t>(
        std::chrono::duration_cast<std::chrono::nanoseconds>(since_boot).count());
}

std::int64_t wall_ns() {
    const auto since_epoch = std::chrono::system_clock::now().time_since_epoch();
    return std::chrono::duration_cast<std::chrono::nanoseconds>(since_epoch).count();
}

std::uint32_t checked_u32(std::size_t value) {
    if (value > std::numeric_limits<std::uint32_t>::max()) {
        // A programmer error: keyframes are chunked far below 4 GiB.
        throw std::length_error("procpolis: name blob exceeds 4 GiB");
    }
    return static_cast<std::uint32_t>(value);
}

/// What one entity adds to every frame: the sum of its column elements.
constexpr std::size_t kFixedBytesPerEntity =
    8 * sizeof(std::uint32_t) + 4 * sizeof(double) + sizeof(EntityKind) + sizeof(FsAttrs);
/// One FileCapabilities table with its offsets and padding, rounded up.
constexpr std::size_t kCapabilitiesBytes = 64;
/// Generous room for the tables, vector headers and padding around the columns.
constexpr std::size_t kFrameOverhead = 1024;

std::size_t encoded_size(const FsEntity& entity) {
    return kFixedBytesPerEntity + entity.name.size() + entity.meta.target.size() +
           (entity.meta.capabilities == Capabilities{} ? 0 : kCapabilitiesBytes);
}

/// CreateVector wants bytes, and names are kept in strings.
flatbuffers::Offset<flatbuffers::Vector<std::uint8_t>>
create_bytes(flatbuffers::FlatBufferBuilder& fbb, std::string_view text) {
    std::uint8_t* target = nullptr;
    const auto vector = fbb.CreateUninitializedVector(text.size(), &target);
    std::ranges::copy(text, target);
    return vector;
}

flatbuffers::Offset<FactGroup> create_group(flatbuffers::FlatBufferBuilder& fbb,
                                            const Facts& group) {
    std::vector<flatbuffers::Offset<Fact>> facts;
    facts.reserve(group.entries.size());
    // Facts about the same item follow each other, so they can share its bytes.
    flatbuffers::Offset<flatbuffers::Vector<std::uint8_t>> item;
    std::string_view written;
    for (const FactEntry& fact : group.entries) {
        if (fact.item != written) {
            item = fact.item.empty() ? 0 : create_bytes(fbb, fact.item);
            written = fact.item;
        }
        const auto key = fbb.CreateSharedString(fact.key);
        const auto text = fact.text.empty() ? 0 : create_bytes(fbb, fact.text);
        facts.push_back(CreateFact(fbb, item, key, fact.number, text, fact.unit, fact.counter));
    }
    const auto name = fbb.CreateString(group.name);
    return CreateFactGroup(fbb, name, group.read_ns, fbb.CreateVector(facts));
}

Bytes encode_frame(std::uint64_t tick, FrameFlags flags, std::span<const FsEntity> entities,
                   std::span<const std::uint32_t> deleted, const std::optional<Coverage>& coverage,
                   std::span<const MountEntry> mounts, std::span<const Facts> facts) {
    // Columns first (struct of arrays, ADR 0004), then one FlatBuffers vector per column.
    const std::size_t n = entities.size();
    const auto column = [&]<typename T>(T FsMeta::* field) {
        std::vector<T> values;
        values.reserve(n);
        for (const FsEntity& entity : entities) {
            values.push_back(entity.meta.*field);
        }
        return values;
    };
    std::vector<std::uint32_t> ids;
    std::vector<std::uint32_t> parents;
    std::vector<std::uint32_t> name_offsets{0};
    std::vector<std::uint8_t> names;
    std::vector<std::uint32_t> target_offsets{0};
    std::vector<std::uint8_t> targets;
    std::size_t bytes = kFrameOverhead;
    ids.reserve(n);
    parents.reserve(n);
    name_offsets.reserve(n + 1);
    target_offsets.reserve(n + 1);
    for (const FsEntity& entity : entities) {
        ids.push_back(entity.id);
        parents.push_back(entity.parent);
        names.insert(names.end(), entity.name.begin(), entity.name.end());
        name_offsets.push_back(checked_u32(names.size()));
        targets.insert(targets.end(), entity.meta.target.begin(), entity.meta.target.end());
        target_offsets.push_back(checked_u32(targets.size()));
        bytes += encoded_size(entity);
    }
    const auto kinds = column(&FsMeta::kind);
    const auto sizes = column(&FsMeta::size);
    const auto modes = column(&FsMeta::mode);
    const auto uids = column(&FsMeta::uid);
    const auto gids = column(&FsMeta::gid);
    const auto links = column(&FsMeta::links);
    const auto mtimes = column(&FsMeta::mtime);
    const auto allocated = column(&FsMeta::allocated);
    const auto inodes = column(&FsMeta::inode);
    const auto attrs = column(&FsMeta::attrs);

    flatbuffers::FlatBufferBuilder fbb{bytes};
    // Tables, because hardly any file has capabilities: a column would be almost all zeros.
    std::vector<flatbuffers::Offset<FileCapabilities>> capabilities;
    for (const FsEntity& entity : entities) {
        const Capabilities& granted = entity.meta.capabilities;
        if (granted != Capabilities{}) {
            capabilities.push_back(CreateFileCapabilities(fbb, entity.id, granted.permitted,
                                                          granted.inheritable, granted.effective,
                                                          granted.root_uid));
        }
    }
    // Left out if empty: FlatBuffers doesn't align an empty vector of doubles, and JavaScript then
    // refuses to open it as a Float64Array.
    flatbuffers::Offset<FsCreates> creates;
    if (n > 0) {
        creates = CreateFsCreatesDirect(fbb, &ids, &parents, &kinds, &sizes, &modes, &name_offsets,
                                        &names, &uids, &gids, &links, &mtimes, &allocated, &inodes,
                                        &attrs, &target_offsets, &targets,
                                        capabilities.empty() ? nullptr : &capabilities);
    }
    const auto deletes = deleted.empty() ? 0 : fbb.CreateVector(deleted.data(), deleted.size());
    const auto covered =
        coverage ? CreateFsCoverage(fbb, coverage->scanning, coverage->unwatched) : 0;
    // Few and rarely sent, so plain tables do; columns pay off for hundreds of thousands of rows.
    std::vector<flatbuffers::Offset<Mount>> mount_offsets;
    for (const MountEntry& mount : mounts) {
        mount_offsets.push_back(CreateMount(
            fbb, mount.id, mount.parent, create_bytes(fbb, mount.point),
            create_bytes(fbb, mount.root), create_bytes(fbb, mount.fs_type),
            create_bytes(fbb, mount.source), create_bytes(fbb, mount.options), mount.read_only,
            mount.total, mount.free, mount.available, mount.fs_read_only));
    }
    const auto mounted = mount_offsets.empty() ? 0 : fbb.CreateVector(mount_offsets);
    std::vector<flatbuffers::Offset<FactGroup>> groups;
    for (const Facts& group : facts) {
        groups.push_back(create_group(fbb, group));
    }
    const auto known = groups.empty() ? 0 : fbb.CreateVector(groups);
    const auto frame =
        CreateFrame(fbb, tick, mono_ns(), wall_ns(), static_cast<std::uint8_t>(flags), creates,
                    deletes, covered, mounted, known);
    return finish(fbb, CreateMessage(fbb, Body::Frame, frame.Union()));
}

} // namespace

Bytes encode_auth(std::string_view token) {
    flatbuffers::FlatBufferBuilder fbb{128};
    const auto auth = CreateAuth(fbb, fbb.CreateString(token));
    return finish(fbb, CreateMessage(fbb, Body::Auth, auth.Union()));
}

Bytes encode_hello() {
    flatbuffers::FlatBufferBuilder fbb{64};
    const auto hello = CreateHello(fbb, kProtocolVersion, kSchemaHash);
    return finish(fbb, CreateMessage(fbb, Body::Hello, hello.Union()));
}

Bytes encode_error(ErrorCode code, std::string_view message) {
    flatbuffers::FlatBufferBuilder fbb{128};
    const auto error = CreateError(fbb, code, fbb.CreateString(message));
    return finish(fbb, CreateMessage(fbb, Body::Error, error.Union()));
}

std::vector<Bytes> encode_keyframe(std::uint64_t tick, std::span<const FsEntity> entities,
                                   Coverage coverage, std::span<const MountEntry> mounts,
                                   std::span<const Facts> facts) {
    std::vector<Bytes> chunks;
    if (!mounts.empty() || !facts.empty()) {
        // A chunk of its own, so that the size limit below only has to count entities.
        chunks.push_back(encode_frame(tick, FrameFlags::Keyframe, {}, {}, coverage, mounts, facts));
    }
    do {
        std::size_t count = 0;
        std::size_t bytes = kFrameOverhead;
        while (count < entities.size()) {
            bytes += encoded_size(entities[count]);
            // Names have at most 255 bytes, root paths and link targets 4096, so one always fits.
            if (bytes > kMaxKeyframeChunkBytes) {
                break;
            }
            ++count;
        }
        const bool last = count == entities.size();
        chunks.push_back(encode_frame(
            tick, last ? FrameFlags::Keyframe | FrameFlags::KeyframeEnd : FrameFlags::Keyframe,
            entities.first(count), {}, coverage, {}, {}));
        entities = entities.subspan(count);
    } while (!entities.empty());
    return chunks;
}

Bytes encode_delta(std::uint64_t tick, const Delta& delta) {
    return encode_frame(tick, {}, delta.changed, delta.deleted, delta.coverage,
                        delta.mounts ? std::span<const MountEntry>{*delta.mounts}
                                     : std::span<const MountEntry>{},
                        delta.facts);
}

std::string_view to_string(DecodeError error) noexcept {
    switch (error) {
    case DecodeError::TooSmall:
        return "message too small";
    case DecodeError::TooLarge:
        return "message too large";
    case DecodeError::SizeMismatch:
        return "size prefix does not match the message length";
    case DecodeError::Invalid:
        return "message failed verification";
    }
    return "unknown decode error";
}

std::expected<const Message*, DecodeError> decode(std::span<const std::uint8_t> bytes,
                                                  std::size_t max_size) {
    constexpr std::size_t kPrefix = sizeof(flatbuffers::uoffset_t);
    if (bytes.size() < 2 * kPrefix) {
        return std::unexpected{DecodeError::TooSmall};
    }
    if (bytes.size() > max_size) {
        return std::unexpected{DecodeError::TooLarge};
    }
    // Exactly one message, no trailing bytes: the prefix must match what was received.
    if (flatbuffers::ReadScalar<flatbuffers::uoffset_t>(bytes.data()) != bytes.size() - kPrefix) {
        return std::unexpected{DecodeError::SizeMismatch};
    }
    // The Verifier walks every offset before we read anything, and checks the file identifier.
    flatbuffers::Verifier verifier{bytes.data(), bytes.size()};
    if (!VerifySizePrefixedMessageBuffer(verifier)) {
        return std::unexpected{DecodeError::Invalid};
    }
    return GetSizePrefixedMessage(bytes.data());
}

} // namespace procpolis::proto
