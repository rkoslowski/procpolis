#pragma once

#include <procpolis/common/result.hpp>
#include <procpolis/common/unique_fd.hpp>
#include <procpolis/sources/accesses.hpp>
#include <procpolis/sources/audit.hpp>
#include <procpolis/sources/fs_source.hpp>
#include <procpolis/sources/installed.hpp>
#include <procpolis/sources/lives.hpp>
#include <procpolis/sources/mounts.hpp>
#include <procpolis/sources/signals.hpp>
#include <procpolis/sources/syscalls.hpp>

#include <sys/types.h>

#include <expected>
#include <filesystem>
#include <optional>
#include <span>
#include <string>
#include <vector>

namespace procpolis::sensor {

/// The files to look at.
struct Files {
    std::vector<sources::FsRoot> roots;
    sources::FileKeys excluded;
    /// The mount table: that of this process, or of the one whose view it took over.
    std::filesystem::path mount_table{sources::kOwnMountTable};
};

/// What the kernel tells by itself, through eBPF. Each is empty if it can't, or nobody asked.
struct Reports {
    std::optional<sources::LifeWatch> lives;
    std::optional<sources::SyscallCounter> syscalls;
    std::optional<sources::AuditWatch> audit;
    std::optional<sources::SignalWatch> signals;
    std::optional<sources::AccessWatch> accesses;
};

/// Opens everything that was named on the command line. Returns a message for the user.
[[nodiscard]] std::expected<Files, std::string>
open_files(std::span<const std::filesystem::path> roots,
           std::span<const std::filesystem::path> excludes);

/// Creates the socket on which the sensor waits. Everybody may knock: who gets in is decided in
/// accept_server().
[[nodiscard]] common::Result<common::UniqueFd> listen_at(const std::filesystem::path& path);

/// Waits for a server that runs as `user`. Nobody can send anything through the connection that it
/// returns, only receive. Throws std::system_error if the socket is broken.
[[nodiscard]] common::UniqueFd accept_server(int listener, uid_t user);

/// Sends everything that is to be seen, and then every change, until the server goes away. Throws
/// what a source throws. `software` remembers what was counted for the server before.
void observe(int server, Files files, Reports& reports, sources::InstalledSoftware& software);

} // namespace procpolis::sensor
