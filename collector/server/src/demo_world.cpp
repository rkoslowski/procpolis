#include <procpolis/server/demo_world.hpp>

namespace procpolis::server {

std::vector<proto::FsEntity> demo_world() {
    using proto::EntityKind;
    constexpr double kKiB = 1024.0;
    constexpr double kMiB = 1024.0 * kKiB;
    constexpr double kGiB = 1024.0 * kMiB;
    // Parent 0 means "no parent": the district is a root. Modes are the usual st_mode bits.
    return {
        {.id = 1,
         .parent = 0,
         .kind = EntityKind::Dir,
         .size = 0.0,
         .mode = 040755,
         .name = "demo"},
        {.id = 2,
         .parent = 1,
         .kind = EntityKind::File,
         .size = kKiB,
         .mode = 0100644,
         .name = "small.txt"},
        {.id = 3,
         .parent = 1,
         .kind = EntityKind::File,
         .size = kMiB,
         .mode = 0100644,
         .name = "medium.bin"},
        {.id = 4,
         .parent = 1,
         .kind = EntityKind::File,
         .size = kGiB,
         .mode = 0100644,
         .name = "large.iso"},
    };
}

} // namespace procpolis::server
