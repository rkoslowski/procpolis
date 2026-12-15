#pragma once

#include <procpolis/proto/messages.hpp>

#include <cstdint>
#include <map>
#include <span>
#include <stdexcept>
#include <string>
#include <unordered_map>

namespace procpolis::test {

/// What a client knows about one entity.
struct Known {
    std::uint32_t parent{};
    std::string name;
    proto::FsMeta meta;

    bool operator==(const Known&) const = default;
};

/// A client's state: what is left after applying a keyframe and the frames after it.
using Client = std::map<std::uint32_t, Known>;

inline void apply(Client& client, std::span<const proto::FsEntity> changed) {
    for (const auto& entity : changed) {
        client[entity.id] = {
            .parent = entity.parent, .name = std::string{entity.name}, .meta = entity.meta};
    }
}

inline void apply(Client& client, const proto::FsDelta& delta) {
    apply(client, delta.changed);
    for (const auto id : delta.deleted) {
        if (client.erase(id) != 1) {
            throw std::logic_error{"a frame deletes an entity the client never heard of"};
        }
    }
}

/// Entities by full path, so that two models with different IDs can be compared.
inline std::map<std::string, proto::FsMeta> by_path(const Client& client) {
    std::map<std::string, proto::FsMeta> result;
    for (const auto& [id, entity] : client) {
        std::string path = entity.name;
        std::size_t steps = 0;
        for (auto parent = entity.parent; parent != 0; parent = client.at(parent).parent) {
            path.insert(0, client.at(parent).name + '/');
            if (++steps > client.size()) {
                // Two directories inside each other: possible for one tick, when a source looked
                // between two renames.
                path.insert(0, "<loop>");
                break;
            }
        }
        result.emplace(path, entity.meta);
    }
    return result;
}

} // namespace procpolis::test
