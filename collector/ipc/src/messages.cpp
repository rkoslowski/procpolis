#include <procpolis/ipc/messages.hpp>

#include <procpolis/proto/sensor_generated.h>
#include <procpolis/proto/tables.hpp>

#include <cmath>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

namespace procpolis::ipc {

namespace {

// `wire` are the generated types, and `model` and `proto` those of the program.
namespace wire = procpolis::sensor;
using flatbuffers::FlatBufferBuilder;
using flatbuffers::Offset;

template <typename Table>
using Tables = flatbuffers::Vector<Offset<Table>>;

// Writing

wire::FileKey to_wire(const model::FileKey& key) {
    return {key.dev, key.ino, key.birth_ns};
}

wire::FileMeta to_wire(const proto::FsMeta& meta) {
    return {meta.kind,  meta.attrs, meta.mode,      meta.uid,   meta.gid,
            meta.links, meta.size,  meta.allocated, meta.mtime, meta.inode};
}

/// A vector with one table per item, or none if there are no items.
template <typename Item, typename Create>
auto create_tables(FlatBufferBuilder& fbb, const std::vector<Item>& items, Create create) {
    std::vector<std::invoke_result_t<Create, FlatBufferBuilder&, const Item&>> tables;
    tables.reserve(items.size());
    for (const Item& item : items) {
        tables.push_back(create(fbb, item));
    }
    return tables.empty() ? 0 : fbb.CreateVector(tables);
}

/// Nothing if the entity has none of them.
Offset<wire::Extras> create_extras(FlatBufferBuilder& fbb, const proto::FsMeta& meta) {
    if (meta.label.empty() && meta.acl.empty() && meta.xattrs.empty() && !meta.program) {
        return 0;
    }
    Offset<wire::Content> content;
    if (const auto& program = meta.program) {
        content = wire::CreateContent(fbb, program->kind,
                                      proto::create_optional_bytes(fbb, program->interpreter),
                                      std::to_underlying(program->hardening));
    }
    return wire::CreateExtras(fbb, proto::create_optional_bytes(fbb, meta.label.text()),
                              proto::create_acl_entries(fbb, meta.acl.access),
                              proto::create_acl_entries(fbb, meta.acl.defaults),
                              proto::create_optional_bytes(fbb, meta.xattrs), content);
}

/// Returns false if something in it is malformed.
bool read_extras(const wire::Extras* extras, proto::FsMeta& meta) {
    if (extras == nullptr) {
        return true;
    }
    auto access = proto::read_acl_entries(extras->access_acl());
    auto defaults = proto::read_acl_entries(extras->default_acl());
    if (!access || !defaults) {
        return false;
    }
    meta.label = proto::Label::of(proto::read_bytes(extras->label()));
    meta.acl = {.access = std::move(*access), .defaults = std::move(*defaults)};
    meta.xattrs = proto::read_bytes(extras->xattrs());
    if (const wire::Content* content = extras->content()) {
        if (content->kind() > proto::ContentKind::MAX) {
            return false;
        }
        meta.program = proto::ProgramInfo{
            .kind = content->kind(),
            .interpreter = std::string{proto::read_bytes(content->interpreter())},
            .hardening = static_cast<proto::ElfHardening>(content->hardening())};
    }
    return true;
}

Offset<wire::Entry> create_entry(FlatBufferBuilder& fbb, const model::Entry& entry) {
    const proto::Capabilities& granted = entry.meta.capabilities;
    const wire::Capabilities capabilities{granted.permitted, granted.inheritable, granted.root_uid,
                                          granted.effective};
    const auto key = to_wire(entry.key);
    const auto meta = to_wire(entry.meta);
    return wire::CreateEntry(fbb, proto::create_bytes(fbb, entry.name), &key, &meta,
                             proto::create_optional_bytes(fbb, entry.meta.target),
                             granted == proto::Capabilities{} ? nullptr : &capabilities,
                             create_extras(fbb, entry.meta));
}

Offset<wire::Sighting> create_sighting(FlatBufferBuilder& fbb, const model::Sighting& sighting) {
    const auto dir = to_wire(sighting.dir);
    return wire::CreateSighting(fbb, &dir, create_entry(fbb, sighting.entry), sighting.gone);
}

Offset<wire::Listing> create_listing(FlatBufferBuilder& fbb, const model::Listing& listing) {
    const auto dir = to_wire(listing.dir);
    const auto meta = to_wire(listing.meta.value_or(proto::FsMeta{}));
    return wire::CreateListing(fbb, &dir, listing.meta ? &meta : nullptr, listing.unreadable,
                               create_tables(fbb, listing.entries, create_entry),
                               listing.meta ? create_extras(fbb, *listing.meta) : 0);
}

Offset<wire::ProcessSighting> create_process(FlatBufferBuilder& fbb,
                                             const model::ProcessSighting& process) {
    Offset<wire::ProcessInfo> info;
    if (process.info) {
        const auto text = [&](const std::string& bytes) {
            return proto::create_optional_bytes(fbb, bytes);
        };
        info = wire::CreateProcessInfo(
            fbb, process.info->flags, text(process.info->name), text(process.info->command),
            text(process.info->exe), text(process.info->cwd), text(process.info->root),
            proto::create_rights(fbb, process.info->rights), text(process.info->cgroup),
            process.info->group, process.info->session, process.info->terminal,
            text(process.info->processors), process.info->policy, process.info->nice,
            process.info->realtime_priority);
    }
    const auto activity = process.activity ? proto::create_activity(fbb, *process.activity) : 0;
    Offset<wire::LoadedCode> code;
    if (process.code) {
        std::vector<wire::FileKey> libraries;
        libraries.reserve(process.code->libraries.size());
        for (const model::FileKey& library : process.code->libraries) {
            libraries.push_back(to_wire(library));
        }
        code = wire::CreateLoadedCode(fbb,
                                      libraries.empty() ? 0 : fbb.CreateVectorOfStructs(libraries),
                                      process.code->writable);
    }
    const auto program = to_wire(process.program.value_or(model::FileKey{}));
    const proto::Usage& usage = process.usage;
    return wire::CreateProcessSighting(
        fbb, process.pid, process.started, process.parent_pid, usage.user, usage.system,
        usage.memory, usage.threads, static_cast<std::uint8_t>(usage.state), info,
        process.program ? &program : nullptr, process.tracer_pid, activity, code);
}

Offset<wire::Pulses> create_pulses(FlatBufferBuilder& fbb, const model::Pulses& pulses) {
    const auto starts =
        create_tables(fbb, pulses.starts, [](auto& builder, const model::ProgramStart& start) {
            const auto program = to_wire(start.program.value_or(model::FileKey{}));
            return wire::CreateProgramStart(builder, start.program ? &program : nullptr,
                                            proto::create_optional_bytes(builder, start.path),
                                            start.parent_pid);
        });
    const auto exits =
        create_tables(fbb, pulses.exits, [](auto& builder, const model::ProcessExit& exit) {
            const auto program = to_wire(exit.program.value_or(model::FileKey{}));
            return wire::CreateProcessExit(builder, exit.program ? &program : nullptr,
                                           proto::create_optional_bytes(builder, exit.path),
                                           exit.pid, exit.status, exit.lasted);
        });
    const auto denials = create_tables(fbb, pulses.denials, proto::create_denial);
    const auto signals = create_tables(fbb, pulses.signals, proto::create_signal);
    const auto accesses =
        create_tables(fbb, pulses.accesses, [](auto& builder, const model::FileAccess& access) {
            const auto file = to_wire(access.file);
            return wire::CreateFileAccess(builder, &file, access.pid, access.written);
        });
    return wire::CreatePulses(fbb, starts, exits, pulses.lost, denials, signals,
                              pulses.lost_signals, accesses);
}

proto::Bytes finish(FlatBufferBuilder& fbb, wire::Body type, Offset<void> body) {
    wire::FinishSizePrefixedMessageBuffer(fbb, wire::CreateMessage(fbb, type, body));
    const auto span = fbb.GetBufferSpan();
    return {span.begin(), span.end()};
}

// Reading. The Verifier has checked all offsets. Any part can still be missing.

model::FileKey from_wire(const wire::FileKey* key) {
    return key == nullptr
               ? model::FileKey{}
               : model::FileKey{.dev = key->dev(), .ino = key->ino(), .birth_ns = key->birth_ns()};
}

/// Returns nothing if a number isn't one. The same holds for everything below.
std::optional<proto::FsMeta> from_wire(const wire::FileMeta& meta) {
    if (!std::isfinite(meta.size()) || !std::isfinite(meta.allocated()) ||
        !std::isfinite(meta.mtime()) || !std::isfinite(meta.inode())) {
        return std::nullopt;
    }
    return proto::FsMeta{.kind = meta.kind(),
                         .attrs = meta.attrs(),
                         .mode = meta.mode(),
                         .uid = meta.uid(),
                         .gid = meta.gid(),
                         .links = meta.links(),
                         .size = meta.size(),
                         .allocated = meta.allocated(),
                         .mtime = meta.mtime(),
                         .inode = meta.inode()};
}

/// Reads every table of a vector that may be missing. Returns false if one of them is malformed.
template <typename Item, typename Table, typename Read>
bool read_tables(const Tables<Table>* tables, std::vector<Item>& items, Read read) {
    if (tables == nullptr) {
        return true;
    }
    items.reserve(tables->size());
    for (const Table* table : *tables) {
        std::optional<Item> item = read(*table);
        if (!item) {
            return false;
        }
        items.push_back(std::move(*item));
    }
    return true;
}

std::optional<model::Entry> read_entry(const wire::Entry& entry) {
    auto meta = entry.meta() == nullptr ? proto::FsMeta{} : from_wire(*entry.meta());
    if (!meta) {
        return std::nullopt;
    }
    meta->target = proto::read_bytes(entry.target());
    if (const wire::Capabilities* granted = entry.capabilities()) {
        meta->capabilities = {.permitted = granted->permitted(),
                              .inheritable = granted->inheritable(),
                              .root_uid = granted->root_uid(),
                              .effective = granted->effective()};
    }
    if (!read_extras(entry.extras(), *meta)) {
        return std::nullopt;
    }
    return model::Entry{.name = std::string{proto::read_bytes(entry.name())},
                        .key = from_wire(entry.key()),
                        .meta = std::move(*meta)};
}

std::optional<model::Sighting> read_sighting(const wire::Sighting& sighting) {
    if (sighting.entry() == nullptr) {
        return std::nullopt;
    }
    auto entry = read_entry(*sighting.entry());
    if (!entry) {
        return std::nullopt;
    }
    return model::Sighting{
        .dir = from_wire(sighting.dir()), .entry = std::move(*entry), .gone = sighting.gone()};
}

std::optional<model::Listing> read_listing(const wire::Listing& table) {
    model::Listing listing{.dir = from_wire(table.dir()),
                           .meta = std::nullopt,
                           .unreadable = table.unreadable(),
                           .entries = {}};
    if (table.meta() != nullptr) {
        listing.meta = from_wire(*table.meta());
        if (!listing.meta || !read_extras(table.extras(), *listing.meta)) {
            return std::nullopt;
        }
    }
    if (!read_tables(table.entries(), listing.entries, read_entry)) {
        return std::nullopt;
    }
    return listing;
}

std::optional<model::ProcessSighting> read_process(const wire::ProcessSighting& table) {
    if (!std::isfinite(table.started()) || !std::isfinite(table.user()) ||
        !std::isfinite(table.system()) || !std::isfinite(table.memory())) {
        return std::nullopt;
    }
    model::ProcessSighting process{.pid = table.pid(),
                                   .started = table.started(),
                                   .parent_pid = table.parent_pid(),
                                   .usage = {.user = table.user(),
                                             .system = table.system(),
                                             .memory = table.memory(),
                                             .threads = table.threads(),
                                             .state = static_cast<char>(table.state())},
                                   .info = std::nullopt,
                                   .program = std::nullopt,
                                   .tracer_pid = table.tracer_pid(),
                                   .activity = std::nullopt};
    if (const wire::ProcessInfo* info = table.info()) {
        process.info = {.flags = info->flags(),
                        .name = std::string{proto::read_bytes(info->name())},
                        .command = std::string{proto::read_bytes(info->command())},
                        .exe = std::string{proto::read_bytes(info->exe())},
                        .cwd = std::string{proto::read_bytes(info->cwd())},
                        .root = std::string{proto::read_bytes(info->root())},
                        .cgroup = std::string{proto::read_bytes(info->cgroup())},
                        .group = info->group(),
                        .session = info->session(),
                        .terminal = info->terminal(),
                        .processors = std::string{proto::read_bytes(info->processors())},
                        .policy = info->policy(),
                        .nice = info->nice(),
                        .realtime_priority = info->realtime_priority()};
        if (info->rights() != nullptr) {
            process.info->rights = proto::read_rights(*info->rights());
            if (!process.info->rights) {
                return std::nullopt;
            }
        }
    }
    if (table.program() != nullptr) {
        process.program = from_wire(table.program());
    }
    if (table.activity() != nullptr) {
        process.activity = proto::read_activity(*table.activity());
        if (!process.activity) {
            return std::nullopt;
        }
    }
    if (const wire::LoadedCode* code = table.code()) {
        auto& loaded =
            process.code.emplace(model::LoadedCode{.libraries = {}, .writable = code->writable()});
        if (code->libraries() != nullptr) {
            for (const wire::FileKey* library : *code->libraries()) {
                loaded.libraries.push_back(from_wire(library));
            }
        }
    }
    return process;
}

std::optional<model::FileKey> read_program(const wire::FileKey* key) {
    return key == nullptr ? std::nullopt : std::optional{from_wire(key)};
}

bool read_pulses(const wire::Pulses& table, model::Pulses& pulses) {
    pulses.lost = table.lost();
    pulses.lost_signals = table.lost_signals();
    const auto read_signal = [](const proto::SignalSent& sent) {
        auto signal = proto::read_signal(sent);
        if (signal) { // only the model may say which process it is
            signal->process = signal->program = signal->sender = 0;
        }
        return signal;
    };
    const auto read_access =
        [](const wire::FileAccess& access) -> std::optional<model::FileAccess> {
        if (access.file() == nullptr) {
            return std::nullopt;
        }
        return model::FileAccess{
            .file = from_wire(access.file()), .pid = access.pid(), .written = access.written()};
    };
    if (!read_tables(table.signals(), pulses.signals, read_signal) ||
        !read_tables(table.accesses(), pulses.accesses, read_access)) {
        return false;
    }
    if (table.denials() != nullptr) {
        for (const proto::AccessDenial* denial : *table.denials()) {
            pulses.denials.push_back(proto::read_denial(*denial));
            pulses.denials.back().process = 0; // only the model may say which process it is
        }
    }
    return read_tables(table.starts(), pulses.starts,
                       [](const wire::ProgramStart& start) {
                           return std::optional{model::ProgramStart{
                               .program = read_program(start.program()),
                               .path = std::string{proto::read_bytes(start.path())},
                               .parent_pid = start.parent_pid()}};
                       }) &&
           read_tables(table.exits(), pulses.exits,
                       [](const wire::ProcessExit& exit) -> std::optional<model::ProcessExit> {
                           if (!std::isfinite(exit.lasted())) {
                               return std::nullopt;
                           }
                           return model::ProcessExit{
                               .program = read_program(exit.program()),
                               .path = std::string{proto::read_bytes(exit.path())},
                               .pid = exit.pid(),
                               .status = exit.status(),
                               .lasted = exit.lasted()};
                       });
}

std::optional<model::Batch> read_batch(const wire::Batch& table) {
    model::Batch batch;
    if (!read_tables(table.roots(), batch.roots, read_entry) ||
        !read_tables(table.sightings(), batch.sightings, read_sighting) ||
        !read_tables(table.listings(), batch.listings, read_listing) ||
        !read_tables(table.facts(), batch.facts, proto::read_group)) {
        return std::nullopt;
    }
    if (const proto::FsCoverage* coverage = table.coverage()) {
        batch.coverage = {.scanning = coverage->scanning(), .unwatched = coverage->unwatched()};
    }
    if (table.mounts() != nullptr) {
        read_tables(table.mounts(), batch.mounts.emplace(), [](const proto::Mount& mount) {
            return std::optional{proto::read_mount(mount)};
        });
    }
    if (const wire::ProcessPass* pass = table.processes()) {
        batch.processes = {.read_ns = pass->read_ns(), .processes = {}, .partial = pass->partial()};
        if (!read_tables(pass->processes(), batch.processes->processes, read_process)) {
            return std::nullopt;
        }
        if (pass->gone() != nullptr) {
            batch.processes->gone.assign(pass->gone()->begin(), pass->gone()->end());
        }
    }
    if (table.pulses() != nullptr && !read_pulses(*table.pulses(), batch.pulses)) {
        return std::nullopt;
    }
    if (table.sockets() != nullptr &&
        !read_tables(table.sockets(), batch.sockets.emplace(), proto::read_socket)) {
        return std::nullopt;
    }
    return batch;
}

} // namespace

proto::Bytes encode(const Hello& hello) {
    FlatBufferBuilder fbb{64};
    const auto table = wire::CreateHello(fbb, hello.schema_hash);
    return finish(fbb, wire::Body::Hello, table.Union());
}

proto::Bytes encode(const model::Batch& batch) {
    FlatBufferBuilder fbb;
    const auto roots = create_tables(fbb, batch.roots, create_entry);
    const auto sightings = create_tables(fbb, batch.sightings, create_sighting);
    const auto listings = create_tables(fbb, batch.listings, create_listing);
    const auto coverage = batch.coverage ? proto::CreateFsCoverage(fbb, batch.coverage->scanning,
                                                                   batch.coverage->unwatched)
                                         : 0;
    Offset<Tables<proto::Mount>> mounts;
    if (batch.mounts) {
        std::vector<Offset<proto::Mount>> tables;
        for (const proto::MountEntry& mount : *batch.mounts) {
            tables.push_back(proto::create_mount(fbb, mount));
        }
        mounts = fbb.CreateVector(tables); // even if empty: that says that nothing is mounted
    }
    const auto facts = create_tables(fbb, batch.facts, proto::create_group);
    Offset<wire::ProcessPass> processes;
    if (batch.processes) {
        const auto tables = create_tables(fbb, batch.processes->processes, create_process);
        const auto& gone = batch.processes->gone;
        processes =
            wire::CreateProcessPass(fbb, batch.processes->read_ns, tables, batch.processes->partial,
                                    gone.empty() ? 0 : fbb.CreateVector(gone));
    }
    const auto pulses = batch.pulses == model::Pulses{} ? 0 : create_pulses(fbb, batch.pulses);
    Offset<Tables<proto::Socket>> sockets;
    if (batch.sockets) {
        std::vector<Offset<proto::Socket>> tables;
        tables.reserve(batch.sockets->size());
        for (const proto::SocketInfo& socket : *batch.sockets) {
            tables.push_back(proto::create_socket(fbb, socket));
        }
        sockets = fbb.CreateVector(tables); // even if empty: then there are none
    }
    const auto table = wire::CreateBatch(fbb, roots, sightings, listings, coverage, mounts, facts,
                                         processes, pulses, sockets);
    return finish(fbb, wire::Body::Batch, table.Union());
}

std::optional<std::variant<Hello, model::Batch>> decode(std::span<const std::uint8_t> bytes) {
    if (bytes.size() < 2 * kPrefixBytes || bytes.size() > kMaxMessageBytes ||
        flatbuffers::ReadScalar<std::uint32_t>(bytes.data()) != bytes.size() - kPrefixBytes) {
        return std::nullopt;
    }
    flatbuffers::Verifier::Options limits;
    // The default is a million, which a directory can have. No table is smaller than four bytes.
    limits.max_tables = static_cast<flatbuffers::uoffset_t>(bytes.size() / 4);
    flatbuffers::Verifier verifier{bytes.data(), bytes.size(), limits};
    if (!wire::VerifySizePrefixedMessageBuffer(verifier)) {
        return std::nullopt;
    }
    const wire::Message& message = *wire::GetSizePrefixedMessage(bytes.data());
    if (const wire::Hello* hello = message.body_as_Hello()) {
        return Hello{.schema_hash = hello->schema_hash()};
    }
    if (const wire::Batch* table = message.body_as_Batch()) {
        if (auto batch = read_batch(*table)) {
            return std::move(*batch);
        }
    }
    return std::nullopt;
}

} // namespace procpolis::ipc
