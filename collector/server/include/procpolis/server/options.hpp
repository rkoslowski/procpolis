#pragma once

#include <cstdint>
#include <expected>
#include <filesystem>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace procpolis::server {

struct Options {
    std::uint16_t port{7407};
    std::optional<std::filesystem::path> web_root;
    /// Directory trees to show. At least one, unless `help` is set.
    std::vector<std::filesystem::path> roots;
    std::vector<std::string> allow_origins;
    /// A new file for the recording (ADR 0014).
    std::optional<std::filesystem::path> record;
    bool help{false};
};

/// Parses the command line (without argv[0]). On error, returns a message for the user.
[[nodiscard]] std::expected<Options, std::string>
parse_options(std::span<const std::string_view> args);

[[nodiscard]] std::string_view usage() noexcept;

} // namespace procpolis::server
