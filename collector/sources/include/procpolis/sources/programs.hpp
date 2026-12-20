#pragma once

#include <procpolis/proto/messages.hpp>

#include <cstddef>
#include <cstdint>
#include <string_view>

namespace procpolis::sources {

/// How much of a file parse_program looks at. ELF program headers are almost always within it.
inline constexpr std::size_t kProgramHead = 4096;

/// Whether the scan reads the start of this file: regular files with an execute bit, and files
/// named like a shared library. All others are left to their name (ADR 0028).
[[nodiscard]] bool is_program_candidate(std::uint32_t mode, std::string_view name);

/// What a file is, from its first bytes (anyone may write them: every offset is checked) and its
/// name, which decides between program and library where ELF alone doesn't.
[[nodiscard]] proto::ProgramInfo parse_program(std::string_view head, std::string_view name);

} // namespace procpolis::sources
