#pragma once

#include <cerrno>
#include <expected>
#include <system_error>

namespace procpolis::common {

/// The result of an operation that can fail with an OS error.
///
/// Why std::expected and not exceptions: in Procpolis, failures such as "the process vanished
/// while we read it" (ENOENT, ESRCH) are ordinary control flow, so they belong in the return
/// type where the caller has to look at them (ADR 0005, CLAUDE.md).
template <typename T>
using Result = std::expected<T, std::error_code>;

/// The current errno as an error code. Call it right after the failing system call.
[[nodiscard]] inline std::error_code last_os_error() noexcept {
    return {errno, std::system_category()};
}

/// Shorthand for returning the current errno: `return fail_errno();`
[[nodiscard]] inline std::unexpected<std::error_code> fail_errno() noexcept {
    return std::unexpected{last_os_error()};
}

} // namespace procpolis::common
