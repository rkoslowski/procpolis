#pragma once

#include <procpolis/common/result.hpp>

#include <filesystem>
#include <optional>

namespace procpolis::server {

/// Gives up every right that a running server doesn't need (ADR 0018), for this thread and all that
/// it starts from now on. Whoever takes the server over then finds a process that can't
/// - open, change or create any file. It can only delete those directly in `deletable_in`, which is
///   for the token file;
/// - open TCP connections or wait for new ones at another port;
/// - send signals to other programs, or talk to them through abstract Unix sockets;
/// - gain rights by starting a setuid program.
/// And no other program of the same user can look into its memory, where the token is.
///
/// Files and sockets that are open already stay usable. There is no way back. A kernel without
/// Landlock, or with an older one, enforces less; that is no error.
[[nodiscard]] common::Result<void>
confine(const std::optional<std::filesystem::path>& deletable_in);

} // namespace procpolis::server
