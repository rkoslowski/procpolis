#include <procpolis/model/world.hpp>

#include <limits>
#include <stdexcept>
#include <utility>

namespace procpolis::model {

void World::add_root(Entry root) {
    add(0, std::move(root));
}

void World::apply(Listing listing) {
    const auto dir = id_by_key_.find(listing.dir);
    if (dir == id_by_key_.end()) {
        return;
    }
    const std::uint32_t parent = dir->second;
    if (listing.unreadable) {
        entities_[parent - 1].meta.attrs |= proto::FsAttrs::Unreadable;
    }
    for (Entry& entry : listing.entries) {
        add(parent, std::move(entry));
    }
}

void World::add(std::uint32_t parent, Entry entry) {
    if (entities_.size() == std::numeric_limits<std::uint32_t>::max()) {
        throw std::length_error("procpolis: out of entity IDs");
    }
    const auto id = static_cast<std::uint32_t>(entities_.size() + 1);
    // A file is its inode: a second hard link to a known one adds no second building (ADR 0003).
    if (!id_by_key_.try_emplace(entry.key, id).second) {
        return;
    }
    entities_.push_back({.parent = parent, .meta = entry.meta, .name = std::move(entry.name)});
}

std::vector<proto::FsEntity> World::entities() const {
    std::vector<proto::FsEntity> result;
    result.reserve(entities_.size());
    for (const Entity& entity : entities_) {
        result.push_back({.id = static_cast<std::uint32_t>(result.size() + 1),
                          .parent = entity.parent,
                          .meta = entity.meta,
                          .name = entity.name});
    }
    return result;
}

} // namespace procpolis::model
