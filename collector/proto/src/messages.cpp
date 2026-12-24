#include <procpolis/proto/messages.hpp>
#include <procpolis/proto/tables.hpp>

#include <boost/unordered/unordered_flat_map.hpp>

#include <algorithm>
#include <chrono>
#include <functional>
#include <limits>
#include <stdexcept>
#include <type_traits>
#include <utility>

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
constexpr std::size_t kFixedBytesPerEntity = 8 * sizeof(std::uint32_t) + 4 * sizeof(double) +
                                             sizeof(EntityKind) + sizeof(FsAttrs) +
                                             sizeof(std::uint16_t);
/// One FileCapabilities table with its offsets and padding, rounded up.
constexpr std::size_t kCapabilitiesBytes = 64;
/// Generous room for the tables, vector headers and padding around the columns.
constexpr std::size_t kFrameOverhead = 1024;

std::size_t encoded_size(const FsEntity& entity) {
    const FsMeta& meta = entity.meta;
    const std::size_t acl = (meta.acl.access.size() + meta.acl.defaults.size()) * sizeof(AclEntry);
    // shortcut: counts a label for every file, though the files of a part share a few, so
    // keyframe parts come out about a quarter smaller than they could be.
    return kFixedBytesPerEntity + entity.name.size() + meta.target.size() +
           meta.label.text().size() + sizeof(std::uint32_t) +
           (meta.capabilities == Capabilities{} ? 0 : kCapabilitiesBytes) +
           (meta.acl.empty() ? 0 : kCapabilitiesBytes + acl) +
           (meta.xattrs.empty() ? 0 : kCapabilitiesBytes + meta.xattrs.size()) +
           (meta.program ? kCapabilitiesBytes + meta.program->interpreter.size() : 0);
}

/// One Process table with the offsets and lengths of its texts, rounded up.
constexpr std::size_t kProcessBytes = 256;
/// The same for one Rights table.
constexpr std::size_t kRightsBytes = 192;

std::size_t encoded_size(const ProcessEntity& process) {
    const ProcessInfo& info = process.info;
    std::size_t rights = 0;
    if (info.rights) {
        const std::size_t ids =
            info.rights->groups.size() + info.rights->uid_map.size() + info.rights->gid_map.size();
        rights = kRightsBytes + info.rights->label.size() + ids * sizeof(std::uint32_t);
    }
    return kProcessBytes + rights + info.name.size() + info.command.size() + info.exe.size() +
           info.cwd.size() + info.root.size() + info.cgroup.size() + info.processors.size() +
           process.libraries.size() * sizeof(std::uint32_t);
}

std::size_t encoded_size(const ProcessActivity& activity) {
    // One Activity table, and one SharedMemory table for each piece, as above.
    std::size_t bytes =
        kProcessBytes + activity.thread_names.size() + activity.open.size() * sizeof(std::uint32_t);
    for (const MemoryFile& file : activity.memory) {
        bytes += kCapabilitiesBytes + file.name.size();
    }
    return bytes + (activity.sockets.size() + activity.pipes.size()) * sizeof(std::uint64_t) +
           (activity.inputs.size() + activity.cameras.size() + activity.microphones.size()) *
               sizeof(std::uint32_t) +
           activity.bpf_programs.size() * sizeof(proto::HeldProgram);
}

/// One Socket table with the offsets and lengths of its texts, rounded up.
constexpr std::size_t kSocketBytes = 128;

std::size_t encoded_size(const SocketInfo& socket) {
    return kSocketBytes + socket.local.size() + socket.remote.size() + socket.path.size();
}

/// What one frame holds. Any of it may be empty.
struct Parts {
    // With {}, because GCC otherwise warns about every initializer that leaves some out.
    // NOLINTBEGIN(readability-redundant-member-init)
    std::span<const FsEntity> entities{};
    std::span<const std::uint32_t> deleted{};
    std::optional<Coverage> coverage{};
    std::span<const MountEntry> mounts{};
    std::span<const Facts> facts{};
    std::span<const ProcessEntity> processes{};
    std::span<const std::uint32_t> ended{};
    const UsagePass* usage{};
    std::span<const ProcessActivity> activities{};
    const Happened* happened{};
    std::span<const SocketInfo> sockets{};
    std::span<const std::uint32_t> closed{};
    // NOLINTEND(readability-redundant-member-init)
};

/// One value of each item, as a column.
template <typename Item, typename Get>
auto column(std::span<const Item> items, Get get) {
    std::vector<std::remove_cvref_t<std::invoke_result_t<Get, const Item&>>> values;
    values.reserve(items.size());
    for (const Item& item : items) {
        values.push_back(std::invoke(get, item));
    }
    return values;
}

flatbuffers::Offset<FsCreates> create_entities(flatbuffers::FlatBufferBuilder& fbb,
                                               std::span<const FsEntity> entities) {
    const std::size_t n = entities.size();
    const auto meta = [&]<typename T>(T FsMeta::* field) {
        return column(entities, [field](const FsEntity& entity) { return entity.meta.*field; });
    };
    std::vector<std::uint32_t> name_offsets{0};
    std::vector<std::uint8_t> names;
    std::vector<std::uint32_t> target_offsets{0};
    std::vector<std::uint8_t> targets;
    name_offsets.reserve(n + 1);
    target_offsets.reserve(n + 1);
    for (const FsEntity& entity : entities) {
        names.insert(names.end(), entity.name.begin(), entity.name.end());
        name_offsets.push_back(checked_u32(names.size()));
        targets.insert(targets.end(), entity.meta.target.begin(), entity.meta.target.end());
        target_offsets.push_back(checked_u32(targets.size()));
    }
    const auto ids = column(entities, &FsEntity::id);
    const auto parents = column(entities, &FsEntity::parent);
    const auto kinds = meta(&FsMeta::kind);
    const auto sizes = meta(&FsMeta::size);
    const auto modes = meta(&FsMeta::mode);
    const auto uids = meta(&FsMeta::uid);
    const auto gids = meta(&FsMeta::gid);
    const auto links = meta(&FsMeta::links);
    const auto mtimes = meta(&FsMeta::mtime);
    const auto allocated = meta(&FsMeta::allocated);
    const auto inodes = meta(&FsMeta::inode);
    const auto attrs = meta(&FsMeta::attrs);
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
    // The labels of this message, numbered from 1 in the order in which they first appear. At most
    // kMaxLabels exist, so the numbers fit.
    boost::unordered_flat_map<Label, std::uint16_t> label_numbers;
    std::vector<std::uint16_t> labels;
    std::vector<std::uint32_t> label_offsets{0};
    std::vector<std::uint8_t> label_names;
    labels.reserve(n);
    for (const FsEntity& entity : entities) {
        const Label label = entity.meta.label;
        if (label.empty()) {
            labels.push_back(0);
            continue;
        }
        const auto [number, added] =
            label_numbers.try_emplace(label, static_cast<std::uint16_t>(label_numbers.size() + 1));
        if (added) {
            label_names.insert(label_names.end(), label.text().begin(), label.text().end());
            label_offsets.push_back(checked_u32(label_names.size()));
        }
        labels.push_back(number->second);
    }
    std::vector<flatbuffers::Offset<FileAcl>> acls;
    std::vector<flatbuffers::Offset<FileXattrs>> xattrs;
    for (const FsEntity& entity : entities) {
        const Acl& acl = entity.meta.acl;
        if (!acl.empty()) {
            acls.push_back(CreateFileAcl(fbb, entity.id, create_acl_entries(fbb, acl.access),
                                         create_acl_entries(fbb, acl.defaults)));
        }
        if (!entity.meta.xattrs.empty()) {
            xattrs.push_back(
                CreateFileXattrs(fbb, entity.id, create_bytes(fbb, entity.meta.xattrs)));
        }
    }
    std::vector<flatbuffers::Offset<FileProgram>> programs;
    for (const FsEntity& entity : entities) {
        if (const auto& program = entity.meta.program) {
            programs.push_back(CreateFileProgram(
                fbb, entity.id, program->kind,
                program->interpreter.empty() ? 0 : create_bytes(fbb, program->interpreter),
                std::to_underlying(program->hardening)));
        }
    }
    const bool any_label = !label_numbers.empty();
    const auto or_none = [](const auto& tables) { return tables.empty() ? nullptr : &tables; };
    return CreateFsCreatesDirect(
        fbb, &ids, &parents, &kinds, &sizes, &modes, &name_offsets, &names, &uids, &gids, &links,
        &mtimes, &allocated, &inodes, &attrs, &target_offsets, &targets, or_none(capabilities),
        any_label ? &labels : nullptr, any_label ? &label_offsets : nullptr,
        any_label ? &label_names : nullptr, or_none(acls), or_none(xattrs), or_none(programs));
}

flatbuffers::Offset<Process> create_process(flatbuffers::FlatBufferBuilder& fbb,
                                            const ProcessEntity& process) {
    const ProcessInfo& info = process.info;
    // Kernel threads have only a name.
    const auto text = [&](const std::string& bytes) { return create_optional_bytes(fbb, bytes); };
    return CreateProcess(
        fbb, process.id, process.parent, process.program, process.pid, process.started,
        static_cast<std::uint16_t>(info.flags), text(info.name), text(info.command), text(info.exe),
        text(info.cwd), text(info.root), create_rights(fbb, info.rights), process.tracer,
        text(info.cgroup), info.group, info.session, info.terminal, text(info.processors),
        info.policy, info.nice, info.realtime_priority,
        process.libraries.empty() ? 0 : fbb.CreateVector(process.libraries), process.writable_code);
}

flatbuffers::Offset<ProcessStats> create_stats(flatbuffers::FlatBufferBuilder& fbb,
                                               const UsagePass& pass) {
    const std::span entries{pass.entries};
    if (entries.empty()) {
        return CreateProcessStats(fbb, pass.read_ns); // no empty columns, see encode_frame
    }
    const auto usage = [&]<typename T>(T Usage::* field) {
        return column(entries, [field](const UsageEntry& entry) { return entry.usage.*field; });
    };
    const auto ids = column(entries, &UsageEntry::id);
    const auto user = usage(&Usage::user);
    const auto system = usage(&Usage::system);
    const auto memory = usage(&Usage::memory);
    const auto threads = usage(&Usage::threads);
    const auto states = column(entries, [](const UsageEntry& entry) {
        return static_cast<std::uint8_t>(entry.usage.state);
    });
    return CreateProcessStatsDirect(fbb, pass.read_ns, &ids, &user, &system, &memory, &threads,
                                    &states);
}

/// A vector with one table per item, or none if there are no items.
template <typename Item, typename Create>
auto create_tables(flatbuffers::FlatBufferBuilder& fbb, std::span<const Item> items,
                   Create create) {
    const auto tables = column(items, [&](const Item& item) { return create(fbb, item); });
    return tables.empty() ? 0 : fbb.CreateVector(tables);
}

flatbuffers::Offset<flatbuffers::Vector<std::uint32_t>>
create_ids(flatbuffers::FlatBufferBuilder& fbb, std::span<const std::uint32_t> ids) {
    return ids.empty() ? 0 : fbb.CreateVector(ids.data(), ids.size());
}

flatbuffers::Offset<Pulses> create_pulses(flatbuffers::FlatBufferBuilder& fbb,
                                          const Happened& happened) {
    const auto starts =
        create_tables(fbb, std::span{happened.starts}, [](auto& builder, const Start& start) {
            return CreateProgramStart(builder, start.program,
                                      create_optional_bytes(builder, start.path), start.parent);
        });
    const auto ends =
        create_tables(fbb, std::span{happened.ends}, [](auto& builder, const End& end) {
            return CreateProcessExit(builder, end.program, create_optional_bytes(builder, end.path),
                                     end.process, end.status, end.lasted);
        });
    const auto denials = create_tables(fbb, std::span{happened.denials}, create_denial);
    const auto signals = create_tables(fbb, std::span{happened.signals}, create_signal);
    std::vector<FileAccess> accesses;
    accesses.reserve(happened.accesses.size());
    for (const Access& access : happened.accesses) {
        accesses.emplace_back(access.file, access.process, access.written);
    }
    return CreatePulses(fbb, starts, ends, happened.lost, denials, signals, happened.lost_signals,
                        accesses.empty() ? 0 : fbb.CreateVectorOfStructs(accesses));
}

/// The numbers at the beginning of a frame.
struct Stamp {
    std::uint64_t tick{};
    FrameFlags flags{};
    std::uint64_t mono_ns{proto::mono_ns()};
    std::int64_t wall_ns{proto::wall_ns()};
};

Bytes encode_frame(const Stamp& stamp, const Parts& parts) {
    std::size_t bytes = kFrameOverhead;
    for (const FsEntity& entity : parts.entities) {
        bytes += encoded_size(entity);
    }
    flatbuffers::FlatBufferBuilder fbb{bytes};
    // Left out if empty: FlatBuffers doesn't align an empty vector of doubles, and JavaScript then
    // refuses to open it as a Float64Array.
    const auto creates = parts.entities.empty() ? flatbuffers::Offset<FsCreates>{}
                                                : create_entities(fbb, parts.entities);
    const auto deletes = create_ids(fbb, parts.deleted);
    const auto coverage =
        parts.coverage ? CreateFsCoverage(fbb, parts.coverage->scanning, parts.coverage->unwatched)
                       : 0;
    // Tables for what is few and rarely sent; columns pay off for hundreds of thousands of rows.
    const auto mounts = create_tables(fbb, parts.mounts, create_mount);
    const auto facts = create_tables(fbb, parts.facts, create_group);
    const auto processes = create_tables(fbb, parts.processes, create_process);
    const auto ends = create_ids(fbb, parts.ended);
    const auto stats = parts.usage == nullptr ? flatbuffers::Offset<ProcessStats>{}
                                              : create_stats(fbb, *parts.usage);
    const auto activities = create_tables(fbb, parts.activities, create_activity);
    const auto pulses = parts.happened == nullptr || parts.happened->empty()
                            ? flatbuffers::Offset<Pulses>{}
                            : create_pulses(fbb, *parts.happened);
    const auto sockets = create_tables(fbb, parts.sockets, create_socket);
    const auto closed = create_ids(fbb, parts.closed);
    const auto frame =
        CreateFrame(fbb, stamp.tick, stamp.mono_ns, stamp.wall_ns,
                    static_cast<std::uint8_t>(stamp.flags), creates, deletes, coverage, mounts,
                    facts, processes, ends, stats, activities, pulses, sockets, closed);
    return finish(fbb, CreateMessage(fbb, Body::Frame, frame.Union()));
}

/// Cuts off and returns as many items as fit into one part of a keyframe. One always does: names
/// have at most 255 bytes, paths and command lines 4096, and the sensor limits the rest.
template <typename Item>
std::span<const Item> take_chunk(std::span<const Item>& rest) {
    std::size_t count = 0;
    std::size_t bytes = kFrameOverhead;
    while (count < rest.size()) {
        bytes += encoded_size(rest[count]);
        if (bytes > kMaxKeyframeChunkBytes) {
            break;
        }
        ++count;
    }
    const auto chunk = rest.first(count);
    rest = rest.subspan(count);
    return chunk;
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

std::vector<Bytes> encode_keyframe(std::uint64_t tick, const Snapshot& state) {
    std::vector<Parts> chunks;
    if (!state.mounts.empty() || !state.facts.empty()) {
        // A chunk of its own, so that the size limit only has to count entities.
        chunks.push_back({.mounts = state.mounts, .facts = state.facts});
    }
    for (std::span rest{state.entities}; !rest.empty();) {
        chunks.push_back({.entities = take_chunk(rest)});
    }
    for (std::span rest{state.processes}; !rest.empty();) {
        chunks.push_back({.processes = take_chunk(rest)});
    }
    for (std::span rest{state.activities}; !rest.empty();) {
        chunks.push_back({.activities = take_chunk(rest)});
    }
    for (std::span rest{state.sockets}; !rest.empty();) {
        chunks.push_back({.sockets = take_chunk(rest)});
    }
    if (state.usage || chunks.empty()) {
        chunks.push_back({.usage = state.usage ? &*state.usage : nullptr});
    }
    std::vector<Bytes> messages;
    for (Parts& chunk : chunks) {
        chunk.coverage = state.coverage;
        const bool last = &chunk == &chunks.back();
        messages.push_back(encode_frame(
            {.tick = tick,
             .flags = last ? FrameFlags::Keyframe | FrameFlags::KeyframeEnd : FrameFlags::Keyframe},
            chunk));
    }
    return messages;
}

namespace {

Bytes encode_changes(const Stamp& stamp, const Delta& delta) {
    return encode_frame(
        stamp, {.entities = delta.changed,
                .deleted = delta.deleted,
                .coverage = delta.coverage,
                .mounts = delta.mounts ? std::span{*delta.mounts} : std::span<const MountEntry>{},
                .facts = delta.facts,
                .processes = delta.processes,
                .ended = delta.ended,
                .usage = delta.usage ? &*delta.usage : nullptr,
                .activities = delta.activities,
                .happened = &delta.happened,
                .sockets = delta.sockets,
                .closed = delta.closed});
}

} // namespace

Bytes encode_delta(std::uint64_t tick, const Delta& delta) {
    return encode_changes({.tick = tick}, delta);
}

Bytes encode_again(const FrameContent& frame) {
    return encode_changes({.tick = frame.tick,
                           .flags = frame.flags,
                           .mono_ns = frame.mono_ns,
                           .wall_ns = frame.wall_ns},
                          frame.delta);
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
