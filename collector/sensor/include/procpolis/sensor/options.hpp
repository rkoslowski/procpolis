#pragma once

#include <procpolis/ipc/messages.hpp>

#include <sys/types.h>

#include <cstdint>
#include <expected>
#include <filesystem>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace procpolis::sensor {

struct Options {
    /// Directory trees to show. At least one, unless `help` is set.
    std::vector<std::filesystem::path> roots;
    /// Files and directories to treat as if they didn't exist.
    std::vector<std::filesystem::path> excludes;
    /// Where to wait for the server.
    std::filesystem::path socket{ipc::kSystemSocket};
    /// The only user whose server gets to see anything. By default, the one who runs the sensor.
    std::optional<uid_t> user;
    /// See the files as this process does (view.hpp).
    std::optional<std::uint32_t> view_of;
    /// Count all system calls, which makes each of them a little slower (syscalls.hpp).
    bool syscalls{false};
    /// Tell which process reads or writes which file. This costs a little, too (accesses.hpp).
    bool accesses{false};
    bool help{false};
};

/// Parses the command line (without argv[0]). On error, returns a message for the user.
[[nodiscard]] std::expected<Options, std::string>
parse_options(std::span<const std::string_view> args);

[[nodiscard]] std::string_view usage() noexcept;

} // namespace procpolis::sensor
