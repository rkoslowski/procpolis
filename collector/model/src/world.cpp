#include <procpolis/model/world.hpp>

#include <boost/unordered/unordered_flat_set.hpp>

#include <algorithm>
#include <limits>
#include <stdexcept>
#include <string_view>
#include <utility>

namespace procpolis::model {

void World::apply(Batch batch) {
    for (Entry& root : batch.roots) {
        link({.dir = kNoRow, .name = std::move(root.name)}, root.key, root.meta);
    }
    for (Sighting& sighting : batch.sightings) {
        const auto dir = row_by_key_.find(sighting.dir);
        if (dir == row_by_key_.end()) {
            continue;
        }
        if (sighting.gone) {
            unlink(dir->second, sighting.entry.name);
        } else {
            link({.dir = dir->second, .name = std::move(sighting.entry.name)}, sighting.entry.key,
                 sighting.entry.meta);
        }
    }
    for (Listing& listing : batch.listings) {
        apply(std::move(listing));
    }
    if (batch.coverage && *batch.coverage != coverage_) {
        coverage_ = *batch.coverage;
        coverage_changed_ = true;
    }
    if (batch.mounts && *batch.mounts != mounts_) {
        mounts_ = std::move(*batch.mounts);
        mounts_changed_ = true;
    }
    for (proto::Facts& facts : batch.facts) {
        apply(std::move(facts));
    }
    apply(std::move(batch.pulses)); // before the processes: the ones that ended are still there
    if (batch.processes) {
        apply(std::move(*batch.processes));
    }
    if (batch.sockets) {
        apply(std::move(*batch.sockets));
    }
    // Only now, after the whole batch: an entity without a name in the middle of it may just be
    // moving.
    delete_orphans();
}

void World::apply(proto::Facts facts) {
    const auto place = std::ranges::lower_bound(facts_, facts.name, {}, &proto::Facts::name);
    const bool known = place != facts_.end() && place->name == facts.name;
    // Counters that stand still are news too: their rate has dropped to zero.
    const bool counts = std::ranges::any_of(facts.entries, &proto::FactEntry::counter);
    if (known && !counts && place->entries == facts.entries) {
        return;
    }
    dirty_facts_.insert(facts.name);
    if (known) {
        *place = std::move(facts);
    } else {
        facts_.insert(place, std::move(facts));
    }
}

void World::apply(Pulses pulses) {
    happened_.lost += pulses.lost;
    const auto is_full = [&] {
        const bool full =
            happened_.starts.size() + happened_.ends.size() + happened_.denials.size() >=
            kMaxPulses;
        happened_.lost += full ? 1 : 0;
        return full;
    };
    const auto id_of_file = [&](const std::optional<FileKey>& key) {
        const auto file = key ? row_by_key_.find(*key) : row_by_key_.end();
        return file == row_by_key_.end() ? 0 : entities_[file->second].id;
    };
    const auto id_of_process = [&](std::uint32_t pid) {
        const auto process = process_by_pid_.find(pid);
        return process == process_by_pid_.end() ? 0 : process->second.entity.id;
    };
    for (ProgramStart& start : pulses.starts) {
        if (!is_full()) {
            const auto program = id_of_file(start.program);
            happened_.starts.push_back({.program = program,
                                        .path = program == 0 ? std::move(start.path) : "",
                                        .parent = id_of_process(start.parent_pid)});
        }
    }
    for (ProcessExit& exit : pulses.exits) {
        if (!is_full()) {
            const auto program = id_of_file(exit.program);
            happened_.ends.push_back({.program = program,
                                      .path = program == 0 ? std::move(exit.path) : "",
                                      .process = id_of_process(exit.pid),
                                      .status = exit.status,
                                      .lasted = exit.lasted});
        }
    }
    for (proto::Denial& denial : pulses.denials) {
        if (!is_full()) {
            denial.process = id_of_process(denial.pid);
            happened_.denials.push_back(std::move(denial));
        }
    }
    happened_.lost_signals += pulses.lost_signals;
    for (proto::Signal& signal : pulses.signals) {
        if (happened_.signals.size() >= kMaxSignals) {
            ++happened_.lost_signals;
            continue;
        }
        signal.process = id_of_process(signal.pid);
        signal.sender = id_of_process(signal.sender_pid);
        const auto process = process_by_pid_.find(signal.pid);
        signal.program = process == process_by_pid_.end() ? 0 : id_of_file(process->second.program);
        happened_.signals.push_back(std::move(signal));
    }
    for (const FileAccess& access : pulses.accesses) {
        const auto file = id_of_file(access.file);
        if (file != 0 && happened_.accesses.size() < kMaxAccesses) {
            happened_.accesses.push_back(
                {.file = file, .process = id_of_process(access.pid), .written = access.written});
        }
    }
}

void World::end(const Process& process) {
    if (process.announced) {
        ended_.push_back(process.entity.id);
        processes_changed_ = true;
    }
}

void World::apply(ProcessPass pass) {
    if (pass.partial && !usage_ns_) {
        return; // the first pass finds them anyway
    }
    for (ProcessSighting& sighting : pass.processes) {
        auto known = process_by_pid_.find(sighting.pid);
        if (known != process_by_pid_.end() && known->second.entity.started != sighting.started) {
            end(known->second); // and the kernel has used its PID again
            process_by_pid_.erase(known);
            known = process_by_pid_.end();
        }
        if (known == process_by_pid_.end()) {
            if (!sighting.info) {
                continue; // it ended before anyone could have a look
            }
            known = process_by_pid_.try_emplace(sighting.pid).first;
            known->second.entity.id = next_id();
            known->second.entity.pid = sighting.pid;
            known->second.entity.started = sighting.started;
            known->second.dirty = true;
        }
        Process& process = known->second;
        process.seen = !pass.partial;
        process.parent_pid = sighting.parent_pid;
        if (!pass.partial && process.usage != sighting.usage) {
            process.usage = sighting.usage;
            process.usage_dirty = true;
        }
        if (sighting.info) {
            process.program = sighting.program;
            process.tracer_pid = sighting.tracer_pid;
            if (process.entity.info != *sighting.info) {
                process.entity.info = std::move(*sighting.info);
                process.dirty = true;
            }
        }
        if (sighting.code) {
            if (process.libraries != sighting.code->libraries) {
                process.libraries = std::move(sighting.code->libraries);
                library_keys_.insert(process.libraries.begin(), process.libraries.end());
                process.entity.libraries = libraries_of(process);
                process.dirty = true;
            }
            process.dirty |= process.entity.writable_code != sighting.code->writable;
            process.entity.writable_code = sighting.code->writable;
        }
        if (sighting.activity) {
            process.activity = std::move(*sighting.activity);
            process.activity->id = process.entity.id;
            process.activity->read_ns = pass.read_ns;
            process.activity_dirty = true;
        }
    }
    if (pass.partial) {
        for (const std::uint32_t pid : pass.gone) {
            if (const auto known = process_by_pid_.find(pid); known != process_by_pid_.end()) {
                end(known->second);
                process_by_pid_.erase(known);
            }
        }
        processes_changed_ |= !pass.processes.empty();
        return;
    }
    boost::unordered::erase_if(process_by_pid_, [&](auto& item) {
        const bool gone = !std::exchange(item.second.seen, false);
        if (gone) {
            end(item.second);
        }
        return gone;
    });
    // Even if no process used anything: that is news about those that did before.
    usage_ns_ = pass.read_ns;
    usage_changed_ = true;
}

void World::apply(std::vector<proto::SocketInfo> sockets) {
    boost::unordered_flat_map<std::uint64_t, Socket> now;
    now.reserve(sockets.size());
    for (proto::SocketInfo& info : sockets) {
        const std::uint64_t inode = info.inode;
        if (now.contains(inode)) {
            continue; // the sensor sends each once; if not, the first one counts
        }
        std::optional<Socket> known;
        if (const auto found = socket_by_inode_.find(inode); found != socket_by_inode_.end()) {
            known = std::move(found->second);
            socket_by_inode_.erase(found);
        }
        if (known && known->info.kind != info.kind) {
            if (known->announced) {
                closed_.push_back(known->info.id); // another one with the same number
            }
            known.reset();
        }
        info.id = known ? known->info.id : next_id();
        if (known && known->info == info) {
            now.emplace(inode, std::move(*known));
            continue;
        }
        now.emplace(inode, Socket{.info = std::move(info), .announced = known && known->announced});
        dirty_sockets_.insert(inode);
    }
    for (const auto& [inode, socket] : socket_by_inode_) {
        if (socket.announced) {
            closed_.push_back(socket.info.id);
        }
        dirty_sockets_.erase(inode);
    }
    socket_by_inode_ = std::move(now);
}

World::Links World::links_of(const Process& process) const {
    const auto id_of = [&](std::uint32_t pid) {
        const auto found = process_by_pid_.find(pid);
        return found == process_by_pid_.end() ? 0 : found->second.entity.id;
    };
    Links links{.parent = id_of(process.parent_pid), .tracer = id_of(process.tracer_pid)};
    if (process.program) {
        if (const auto file = row_by_key_.find(*process.program); file != row_by_key_.end()) {
            links.program = entities_[file->second].id;
        }
    }
    return links;
}

std::vector<std::uint32_t> World::libraries_of(const Process& process) const {
    std::vector<std::uint32_t> result;
    result.reserve(process.libraries.size());
    for (const FileKey& library : process.libraries) {
        if (const auto file = row_by_key_.find(library); file != row_by_key_.end()) {
            result.push_back(entities_[file->second].id);
        }
    }
    std::ranges::sort(result);
    const auto [first, last] = std::ranges::unique(result);
    result.erase(first, last);
    return result;
}

void World::apply(Listing listing) {
    const auto found = row_by_key_.find(listing.dir);
    if (found == row_by_key_.end() || !entities_[found->second].children) {
        return;
    }
    const Row dir = found->second;
    if (listing.meta) {
        set_meta(dir, *listing.meta);
    }
    for (const Entry& entry : listing.entries) {
        link({.dir = dir, .name = entry.name}, entry.key, entry.meta);
    }

    Entity& entity = entities_[dir];
    if (entity.children->size() != listing.entries.size()) {
        boost::unordered_flat_set<std::string_view> present;
        for (const Entry& entry : listing.entries) {
            present.insert(entry.name);
        }
        std::vector<std::string> missing;
        for (const auto& [name, row] : *entity.children) {
            if (!present.contains(name)) {
                missing.push_back(name);
            }
        }
        for (const std::string& name : missing) {
            unlink(dir, name);
        }
    }

    auto attrs = entity.meta.attrs & ~proto::FsAttrs::Unreadable;
    if (listing.unreadable) {
        attrs |= proto::FsAttrs::Unreadable;
    }
    if (attrs != entity.meta.attrs) {
        entity.meta.attrs = attrs;
        mark_dirty(dir);
    }
}

void World::link(Place place, const FileKey& key, const proto::FsMeta& meta) {
    const Row row = find_or_add(key, meta);
    if (place.dir != kNoRow) {
        Entity& dir = entities_[place.dir];
        if (!dir.children) {
            return; // Not a directory: the observation is inconsistent, so it is dropped.
        }
        const auto [child, added] = dir.children->try_emplace(place.name, row);
        if (!added && child->second != row) {
            // The name now means another file. Editors save this way: write a new file, then
            // rename it over the old one.
            drop_place(child->second, place);
            child->second = row;
        } else if (!added) {
            return;
        }
    }
    auto& places = entities_[row].places;
    if (std::ranges::find(places, place) == places.end()) {
        places.push_back(std::move(place));
        if (places.size() == 1) {
            mark_dirty(row); // new, or it lost its old name earlier in this batch
        }
    }
}

World::Row World::find_or_add(const FileKey& key, const proto::FsMeta& meta) {
    const auto [found, added] = row_by_key_.try_emplace(key, kNoRow);
    if (!added) {
        set_meta(found->second, meta);
        return found->second;
    }
    const std::uint32_t id = next_id();
    Row row = 0;
    if (free_rows_.empty()) {
        row = static_cast<Row>(entities_.size());
        entities_.emplace_back();
    } else {
        row = free_rows_.back();
        free_rows_.pop_back();
    }
    found->second = row;
    Entity& entity = entities_[row];
    entity.id = id;
    entity.key = key;
    notice(key);
    entity.meta = meta;
    if (meta.kind == proto::EntityKind::Dir) {
        entity.children = std::make_unique<Children>();
    }
    // Without a name it would never be deleted, should link() turn the observation down.
    orphans_.push_back(row);
    return row;
}

std::uint32_t World::next_id() {
    if (last_id_ == std::numeric_limits<std::uint32_t>::max()) {
        throw std::length_error("procpolis: out of entity IDs");
    }
    return ++last_id_;
}

void World::set_meta(Row row, proto::FsMeta meta) {
    proto::FsMeta& current = entities_[row].meta;
    // Only a listing can tell whether a directory is readable, so this stays as it was.
    meta.attrs |= current.attrs & proto::FsAttrs::Unreadable;
    if (current != meta) {
        current = std::move(meta);
        mark_dirty(row);
    }
}

void World::unlink(Row dir, const std::string& name) {
    auto& children = entities_[dir].children;
    if (!children) {
        return;
    }
    const auto child = children->find(name);
    if (child == children->end()) {
        return;
    }
    const Row row = child->second;
    children->erase(child);
    drop_place(row, {.dir = dir, .name = name});
}

void World::drop_place(Row row, const Place& place) {
    auto& places = entities_[row].places;
    const auto found = std::ranges::find(places, place);
    if (found == places.end()) {
        return;
    }
    const bool was_first = found == places.begin();
    places.erase(found);
    if (places.empty()) {
        orphans_.push_back(row);
    } else if (was_first) {
        mark_dirty(row); // it moves to its next name
    }
}

void World::delete_orphans() {
    while (!orphans_.empty()) {
        const Row row = orphans_.back();
        orphans_.pop_back();
        Entity& entity = entities_[row];
        if (entity.id == 0 || !entity.places.empty()) {
            continue; // already deleted, or it found a new name
        }
        if (entity.children) {
            for (const auto& [name, child] : *entity.children) {
                drop_place(child, {.dir = row, .name = name});
            }
        }
        if (entity.announced) {
            deleted_.push_back(entity.id);
        }
        row_by_key_.erase(entity.key);
        notice(entity.key);
        entity = Entity{};
        free_rows_.push_back(row);
    }
}

void World::mark_dirty(Row row) {
    if (!entities_[row].dirty) {
        entities_[row].dirty = true;
        dirty_.push_back(row);
    }
}

proto::FsEntity World::describe(const Entity& entity) const {
    const Place& place = entity.places.front();
    return {.id = entity.id,
            .parent = place.dir == kNoRow ? 0 : entities_[place.dir].id,
            .meta = entity.meta,
            .name = place.name};
}

proto::Snapshot World::snapshot() const {
    proto::Snapshot result{.entities = {},
                           .coverage = coverage_,
                           .mounts = mounts_,
                           .facts = facts_,
                           .processes = {},
                           .usage = {},
                           .activities = {},
                           .sockets = {}};
    result.entities.reserve(size());
    for (const Entity& entity : entities_) {
        if (entity.id != 0) {
            result.entities.push_back(describe(entity));
        }
    }
    if (usage_ns_) {
        auto& usage = result.usage.emplace(proto::UsagePass{.read_ns = *usage_ns_, .entries = {}});
        for (const auto& [pid, process] : process_by_pid_) {
            const Links links = links_of(process);
            auto& entity = result.processes.emplace_back(process.entity);
            entity.parent = links.parent;
            entity.program = links.program;
            entity.tracer = links.tracer;
            if (libraries_stale_) {
                entity.libraries = libraries_of(process);
            }
            if (process.usage) {
                usage.entries.push_back({.id = entity.id, .usage = *process.usage});
            }
            if (process.activity) {
                result.activities.push_back(*process.activity);
            }
        }
    }
    result.sockets.reserve(socket_by_inode_.size());
    for (const auto& [inode, socket] : socket_by_inode_) {
        result.sockets.push_back(socket.info);
    }
    return result;
}

proto::Delta World::take_delta() {
    proto::Delta delta;
    delta.changed.reserve(dirty_.size());
    for (const Row row : dirty_) {
        Entity& entity = entities_[row];
        // A row can be listed twice, or be free again, if entities came and went in one tick.
        if (entity.dirty) {
            entity.dirty = false;
            entity.announced = true;
            delta.changed.push_back(describe(entity));
        }
    }
    dirty_.clear();
    delta.deleted = std::exchange(deleted_, {});
    if (std::exchange(coverage_changed_, false)) {
        delta.coverage = coverage_;
    }
    if (std::exchange(mounts_changed_, false)) {
        delta.mounts = mounts_;
    }
    for (const proto::Facts& facts : facts_) {
        if (dirty_facts_.contains(facts.name)) {
            delta.facts.push_back(facts);
        }
    }
    dirty_facts_.clear();
    take_processes(delta);
    delta.happened = std::exchange(happened_, {});
    for (const std::uint64_t inode : dirty_sockets_) {
        Socket& socket = socket_by_inode_.at(inode);
        socket.announced = true;
        delta.sockets.push_back(socket.info);
    }
    dirty_sockets_.clear();
    delta.closed = std::exchange(closed_, {});
    return delta;
}

void World::take_processes(proto::Delta& delta) {
    processes_changed_ = false;
    if (std::exchange(usage_changed_, false)) {
        delta.usage.emplace(proto::UsagePass{.read_ns = usage_ns_.value_or(0), .entries = {}});
    }
    const bool libraries_stale = std::exchange(libraries_stale_, false);
    if (libraries_stale) {
        library_keys_.clear(); // those of processes that have ended go
    }
    for (auto& [pid, process] : process_by_pid_) {
        proto::ProcessEntity& entity = process.entity;
        if (libraries_stale) {
            library_keys_.insert(process.libraries.begin(), process.libraries.end());
            auto libraries = libraries_of(process);
            process.dirty |= libraries != entity.libraries;
            entity.libraries = std::move(libraries);
        }
        // The links can change although the process didn't, because a file or its parent did.
        const Links links = links_of(process);
        if (process.dirty || links.parent != entity.parent || links.program != entity.program ||
            links.tracer != entity.tracer) {
            process.dirty = false;
            process.announced = true;
            entity.parent = links.parent;
            entity.program = links.program;
            entity.tracer = links.tracer;
            delta.processes.push_back(entity);
        }
        if (process.usage && process.usage_dirty && delta.usage) {
            process.usage_dirty = false;
            delta.usage->entries.push_back({.id = entity.id, .usage = *process.usage});
        }
        if (process.activity && std::exchange(process.activity_dirty, false)) {
            delta.activities.push_back(*process.activity);
        }
    }
    delta.ended = std::exchange(ended_, {});
}

} // namespace procpolis::model
