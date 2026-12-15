#pragma once

#include <procpolis/proto/messages.hpp>

#include <vector>

namespace procpolis::server {

/// The hard-coded M0 world: one district with three buildings of very different sizes, so the
/// whole path (C++ encoder → WebSocket → TypeScript decoder → city) can be checked by eye.
/// M1 replaces it with a real filesystem scan.
[[nodiscard]] std::vector<proto::FsEntity> demo_world();

} // namespace procpolis::server
