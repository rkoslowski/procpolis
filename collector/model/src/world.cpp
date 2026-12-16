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
    if (last_id_ == std::numeric_limits<std::uint32_t>::max()) {
        throw std::length_error("procpolis: out of entity IDs");
    }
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
    entity.id = ++last_id_;
    entity.key = key;
    entity.meta = meta;
    if (meta.kind == proto::EntityKind::Dir) {
        entity.children = std::make_unique<Children>();
    }
    // Without a name it would never be deleted, should link() turn the observation down.
    orphans_.push_back(row);
    return row;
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
    proto::Snapshot result{
        .entities = {}, .coverage = coverage_, .mounts = mounts_, .facts = facts_};
    result.entities.reserve(size());
    for (const Entity& entity : entities_) {
        if (entity.id != 0) {
            result.entities.push_back(describe(entity));
        }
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
    return delta;
}

} // namespace procpolis::model
