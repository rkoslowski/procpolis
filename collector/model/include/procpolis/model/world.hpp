#pragma once

#include <procpolis/model/observation.hpp>

#include <boost/unordered/unordered_flat_map.hpp>

#include <cstddef>
#include <cstdint>
#include <vector>

namespace procpolis::model {

/// The world model: which entities exist right now, under stable IDs (ADR 0003).
///
/// Not thread-safe on purpose. One thread owns it, so it needs no locks (ADR 0005).
class World {
public:
    /// Adds a scanned root directory. `root.name` is its absolute path.
    void add_root(Entry root);

    /// Adds what a directory contains. The directory itself must be known already; a listing for
    /// an unknown one is ignored, because it vanished in the meantime.
    void apply(Listing listing);

    [[nodiscard]] std::size_t size() const noexcept { return entities_.size(); }

    /// Every entity, parents before their children. The names point into the model, so the result
    /// is valid only until the next change.
    [[nodiscard]] std::vector<proto::FsEntity> entities() const;

private:
    // An array of structs, not a struct of arrays: every operation here reads or writes most
    // fields of one entity, and only the wire format benefits from columns.
    struct Entity {
        std::uint32_t parent{};
        proto::FsMeta meta;
        std::string name;
    };

    void add(std::uint32_t parent, Entry entry);

    /// Entity i has ID i + 1; ID 0 means "none".
    std::vector<Entity> entities_;
    boost::unordered_flat_map<FileKey, std::uint32_t> id_by_key_;
};

} // namespace procpolis::model
