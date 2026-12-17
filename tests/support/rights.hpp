#pragma once

#include <procpolis/proto/messages.hpp>

namespace procpolis::test {

/// Rights in which every field has a value of its own.
inline proto::ProcessRights some_rights() {
    return {.uids = {1, 2, 3, 4},
            .gids = {5, 6, 7, 8},
            .groups = {9},
            .cap_effective = 1ULL << 40U,
            .cap_permitted = 11,
            .cap_inheritable = 12,
            .cap_bounding = 13,
            .cap_ambient = 14,
            .no_new_privs = true,
            .seccomp = proto::SeccompMode::Filter,
            .seccomp_filters = 15,
            .label = "a_t",
            .namespaces = {21, 22, 23, 24, 25, 26, 27, 28},
            .uid_map = {0, 1000, 1},
            .gid_map = {0, 1000, 1, 1, 5000, 10}};
}

} // namespace procpolis::test
