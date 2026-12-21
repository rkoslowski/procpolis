#include <procpolis/proto/messages.hpp>
#include <procpolis/proto/tables.hpp>

#include <boost/unordered/unordered_flat_map.hpp>

#include <bit>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>

namespace procpolis::proto {

namespace {

// The Verifier has checked that every vector lies inside the message. What it can't know is how the
// vectors relate to each other, so that is checked here. readFsColumns() in
// web/src/protocol/reader.ts applies the same rules.

/// Whether the column has `n` elements that can be read. The Verifier checks the alignment of a
/// vector's length, but not of 8-byte elements after it: reading those would be undefined behavior.
template <typename T>
bool is_valid(const flatbuffers::Vector<T>* column, std::size_t n) {
    return column == nullptr ||
           (column->size() == n && std::bit_cast<std::uintptr_t>(column->data()) % alignof(T) == 0);
}

/// A column that is missing holds zeros: the recording is older than the column.
template <typename T>
T at(const flatbuffers::Vector<T>* column, flatbuffers::uoffset_t i) {
    return column == nullptr ? T{} : column->Get(i);
}

/// `n` pieces of text in one blob: piece i goes from offset i to offset i + 1.
class Pieces {
public:
    Pieces(const flatbuffers::Vector<std::uint32_t>* offsets,
           const flatbuffers::Vector<std::uint8_t>* blob)
        : offsets_{offsets}, blob_{read_bytes(blob)} {}

    /// Whether the offsets start at 0, never decrease and end at the end of the blob.
    [[nodiscard]] bool are_valid(std::size_t n) const {
        if (offsets_ == nullptr) {
            return blob_.empty();
        }
        if (offsets_->size() != n + 1 || offsets_->Get(0) != 0) {
            return false;
        }
        for (flatbuffers::uoffset_t i = 0; i < n; ++i) {
            if (offsets_->Get(i + 1) < offsets_->Get(i)) {
                return false;
            }
        }
        return offsets_->Get(static_cast<flatbuffers::uoffset_t>(n)) == blob_.size();
    }

    [[nodiscard]] std::string_view operator[](flatbuffers::uoffset_t i) const {
        if (offsets_ == nullptr) {
            return {};
        }
        return blob_.substr(offsets_->Get(i), offsets_->Get(i + 1) - offsets_->Get(i));
    }

private:
    const flatbuffers::Vector<std::uint32_t>* offsets_;
    std::string_view blob_;
};

std::optional<std::vector<FsEntity>> read_creates(const FsCreates& fs) {
    const std::size_t n = fs.ids() == nullptr ? 0 : fs.ids()->size();
    const Pieces names{fs.name_offsets(), fs.names()};
    const Pieces targets{fs.target_offsets(), fs.targets()};
    if (!is_valid(fs.parents(), n) || !is_valid(fs.kinds(), n) || !is_valid(fs.sizes(), n) ||
        !is_valid(fs.modes(), n) || !is_valid(fs.uids(), n) || !is_valid(fs.gids(), n) ||
        !is_valid(fs.links(), n) || !is_valid(fs.mtimes(), n) || !is_valid(fs.allocated(), n) ||
        !is_valid(fs.inodes(), n) || !is_valid(fs.attrs(), n) || !names.are_valid(n) ||
        !targets.are_valid(n)) {
        return std::nullopt;
    }
    // Each piece of the dictionary is interned once, not once per file.
    const auto dictionary_size =
        fs.label_offsets() == nullptr ? std::size_t{0} : fs.label_offsets()->size() - 1;
    const Pieces label_names{fs.label_offsets(), fs.label_names()};
    if (!is_valid(fs.labels(), n) ||
        (fs.label_offsets() != nullptr && fs.label_offsets()->empty()) ||
        !label_names.are_valid(dictionary_size) || dictionary_size > kMaxLabels) {
        return std::nullopt;
    }
    std::vector<Label> dictionary{Label{}};
    for (flatbuffers::uoffset_t j = 0; j < dictionary_size; ++j) {
        dictionary.push_back(Label::of(label_names[j]));
    }
    boost::unordered_flat_map<std::uint32_t, Acl> acls;
    if (fs.acls() != nullptr) {
        for (const FileAcl* acl : *fs.acls()) {
            auto access = read_acl_entries(acl->access());
            auto defaults = read_acl_entries(acl->defaults());
            if (!access || !defaults) {
                return std::nullopt;
            }
            acls.insert_or_assign(
                acl->id(), Acl{.access = std::move(*access), .defaults = std::move(*defaults)});
        }
    }
    boost::unordered_flat_map<std::uint32_t, std::string_view> xattrs;
    if (fs.xattrs() != nullptr) {
        for (const FileXattrs* attributes : *fs.xattrs()) {
            xattrs.insert_or_assign(attributes->id(), read_bytes(attributes->names()));
        }
    }
    boost::unordered_flat_map<std::uint32_t, ProgramInfo> programs;
    if (fs.programs() != nullptr) {
        for (const FileProgram* program : *fs.programs()) {
            programs.insert_or_assign(
                program->id(),
                ProgramInfo{.kind = program->kind(),
                            .interpreter = std::string{read_bytes(program->interpreter())},
                            .hardening = static_cast<ElfHardening>(program->hardening())});
        }
    }
    boost::unordered_flat_map<std::uint32_t, Capabilities> capabilities;
    if (fs.capabilities() != nullptr) {
        for (const FileCapabilities* granted : *fs.capabilities()) {
            capabilities.insert_or_assign(granted->id(),
                                          Capabilities{.permitted = granted->permitted(),
                                                       .inheritable = granted->inheritable(),
                                                       .root_uid = granted->root_uid(),
                                                       .effective = granted->effective()});
        }
    }
    std::vector<FsEntity> entities;
    entities.reserve(n);
    for (flatbuffers::uoffset_t i = 0; i < n; ++i) {
        const std::uint32_t id = fs.ids()->Get(i);
        const auto granted = capabilities.find(id);
        const std::uint16_t label = at(fs.labels(), i);
        if (label >= dictionary.size()) {
            return std::nullopt;
        }
        const auto acl = acls.find(id);
        const auto names_of = xattrs.find(id);
        const auto program = programs.find(id);
        entities.push_back(
            {.id = id,
             .parent = at(fs.parents(), i),
             .meta = {.kind = at(fs.kinds(), i),
                      .attrs = at(fs.attrs(), i),
                      .mode = at(fs.modes(), i),
                      .uid = at(fs.uids(), i),
                      .gid = at(fs.gids(), i),
                      .links = at(fs.links(), i),
                      .size = at(fs.sizes(), i),
                      .allocated = at(fs.allocated(), i),
                      .mtime = at(fs.mtimes(), i),
                      .inode = at(fs.inodes(), i),
                      .target = std::string{targets[i]},
                      .capabilities =
                          granted == capabilities.end() ? Capabilities{} : granted->second,
                      .label = dictionary[label],
                      .acl = acl == acls.end() ? Acl{} : acl->second,
                      .xattrs = std::string{names_of == xattrs.end() ? std::string_view{}
                                                                     : names_of->second},
                      .program = program == programs.end() ? std::nullopt
                                                           : std::optional{program->second}},
             .name = names[i]});
    }
    return entities;
}

/// Returns nothing if its start isn't a number, for the same reason.
std::optional<ProcessEntity> read_process(const Process& process) {
    if (!std::isfinite(process.started())) {
        return std::nullopt;
    }
    std::optional<ProcessRights> rights;
    if (process.rights() != nullptr) {
        rights = read_rights(*process.rights());
        if (!rights) {
            return std::nullopt;
        }
    }
    std::vector<std::uint32_t> libraries;
    if (process.libraries() != nullptr) {
        libraries.assign(process.libraries()->begin(), process.libraries()->end());
    }
    return ProcessEntity{.id = process.id(),
                         .parent = process.parent(),
                         .program = process.program(),
                         .pid = process.pid(),
                         .started = process.started(),
                         .info = {.flags = ProcessFlags{process.flags()},
                                  .name = std::string{read_bytes(process.name())},
                                  .command = std::string{read_bytes(process.command())},
                                  .exe = std::string{read_bytes(process.exe())},
                                  .cwd = std::string{read_bytes(process.cwd())},
                                  .root = std::string{read_bytes(process.root())},
                                  .rights = std::move(rights),
                                  .cgroup = std::string{read_bytes(process.cgroup())},
                                  .group = process.group(),
                                  .session = process.session(),
                                  .terminal = process.terminal(),
                                  .processors = std::string{read_bytes(process.processors())},
                                  .policy = process.policy(),
                                  .nice = process.nice(),
                                  .realtime_priority = process.realtime_priority()},
                         .tracer = process.tracer(),
                         .libraries = std::move(libraries),
                         .writable_code = process.writable_code()};
}

std::optional<UsagePass> read_stats(const ProcessStats& stats) {
    const std::size_t n = stats.ids() == nullptr ? 0 : stats.ids()->size();
    if (!is_valid(stats.user(), n) || !is_valid(stats.system(), n) ||
        !is_valid(stats.memory(), n) || !is_valid(stats.threads(), n) ||
        !is_valid(stats.states(), n)) {
        return std::nullopt;
    }
    UsagePass pass{.read_ns = stats.read_ns(), .entries = {}};
    pass.entries.reserve(n);
    for (flatbuffers::uoffset_t i = 0; i < n; ++i) {
        const Usage usage{.user = at(stats.user(), i),
                          .system = at(stats.system(), i),
                          .memory = at(stats.memory(), i),
                          .threads = at(stats.threads(), i),
                          .state = static_cast<char>(at(stats.states(), i))};
        if (!std::isfinite(usage.user) || !std::isfinite(usage.system) ||
            !std::isfinite(usage.memory)) {
            return std::nullopt;
        }
        pass.entries.push_back({.id = stats.ids()->Get(i), .usage = usage});
    }
    return pass;
}

std::optional<Happened> read_pulses(const Pulses& pulses) {
    Happened happened;
    happened.lost = pulses.lost();
    if (pulses.denials() != nullptr) {
        for (const AccessDenial* denial : *pulses.denials()) {
            happened.denials.push_back(read_denial(*denial));
        }
    }
    if (pulses.signals() != nullptr) {
        for (const SignalSent* table : *pulses.signals()) {
            auto signal = read_signal(*table);
            if (!signal) {
                return std::nullopt;
            }
            happened.signals.push_back(std::move(*signal));
        }
    }
    happened.lost_signals = pulses.lost_signals();
    if (pulses.accesses() != nullptr) {
        for (const FileAccess* access : *pulses.accesses()) {
            happened.accesses.push_back({.file = access->file(),
                                         .process = access->process(),
                                         .written = access->written()});
        }
    }
    if (pulses.starts() != nullptr) {
        happened.starts.reserve(pulses.starts()->size());
        for (const ProgramStart* start : *pulses.starts()) {
            happened.starts.push_back({.program = start->program(),
                                       .path = std::string{read_bytes(start->path())},
                                       .parent = start->parent()});
        }
    }
    if (pulses.exits() != nullptr) {
        happened.ends.reserve(pulses.exits()->size());
        for (const ProcessExit* exit : *pulses.exits()) {
            if (!std::isfinite(exit->lasted())) {
                return std::nullopt;
            }
            happened.ends.push_back({.program = exit->program(),
                                     .path = std::string{read_bytes(exit->path())},
                                     .process = exit->process(),
                                     .status = exit->status(),
                                     .lasted = exit->lasted()});
        }
    }
    return happened;
}

} // namespace

std::optional<FrameContent> read_frame(const Frame& frame) {
    FrameContent content{.tick = frame.tick(),
                         .mono_ns = frame.mono_ns(),
                         .wall_ns = frame.wall_ns(),
                         .flags = FrameFlags{frame.flags()},
                         .delta = {}};
    if (frame.fs_creates() != nullptr) {
        auto entities = read_creates(*frame.fs_creates());
        if (!entities) {
            return std::nullopt;
        }
        content.delta.changed = std::move(*entities);
    }
    if (frame.fs_deletes() != nullptr) {
        content.delta.deleted.assign(frame.fs_deletes()->begin(), frame.fs_deletes()->end());
    }
    if (const FsCoverage* coverage = frame.fs_coverage()) {
        content.delta.coverage =
            Coverage{.scanning = coverage->scanning(), .unwatched = coverage->unwatched()};
    }
    if (frame.mounts() != nullptr && !frame.mounts()->empty()) {
        auto& mounts = content.delta.mounts.emplace();
        mounts.reserve(frame.mounts()->size());
        for (const Mount* mount : *frame.mounts()) {
            mounts.push_back(read_mount(*mount));
        }
    }
    if (frame.facts() != nullptr) {
        content.delta.facts.reserve(frame.facts()->size());
        for (const FactGroup* group : *frame.facts()) {
            auto facts = read_group(*group);
            if (!facts) {
                return std::nullopt;
            }
            content.delta.facts.push_back(std::move(*facts));
        }
    }
    if (frame.processes() != nullptr) {
        content.delta.processes.reserve(frame.processes()->size());
        for (const Process* table : *frame.processes()) {
            auto process = read_process(*table);
            if (!process) {
                return std::nullopt;
            }
            content.delta.processes.push_back(std::move(*process));
        }
    }
    if (frame.process_ends() != nullptr) {
        content.delta.ended.assign(frame.process_ends()->begin(), frame.process_ends()->end());
    }
    if (frame.process_stats() != nullptr) {
        content.delta.usage = read_stats(*frame.process_stats());
        if (!content.delta.usage) {
            return std::nullopt;
        }
    }
    if (frame.activities() != nullptr) {
        content.delta.activities.reserve(frame.activities()->size());
        for (const Activity* table : *frame.activities()) {
            auto activity = read_activity(*table);
            if (!activity) {
                return std::nullopt;
            }
            content.delta.activities.push_back(std::move(*activity));
        }
    }
    if (frame.pulses() != nullptr) {
        auto happened = read_pulses(*frame.pulses());
        if (!happened) {
            return std::nullopt;
        }
        content.delta.happened = std::move(*happened);
    }
    if (frame.sockets() != nullptr) {
        content.delta.sockets.reserve(frame.sockets()->size());
        for (const Socket* table : *frame.sockets()) {
            auto socket = read_socket(*table);
            if (!socket) {
                return std::nullopt;
            }
            content.delta.sockets.push_back(std::move(*socket));
        }
    }
    if (frame.socket_ends() != nullptr) {
        content.delta.closed.assign(frame.socket_ends()->begin(), frame.socket_ends()->end());
    }
    return content;
}

} // namespace procpolis::proto
