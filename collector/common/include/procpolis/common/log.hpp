#pragma once

#include <cstdio>
#include <format>
#include <print>
#include <utility>

namespace procpolis::common {

/// Minimal logging to stderr. Never pass tokens, command lines or other untrusted text that hasn't
/// been sanitized: a header value printed raw can carry terminal escape sequences (CLAUDE.md).
template <typename... Args>
void log_info(std::format_string<Args...> fmt, Args&&... args) {
    std::print(stderr, "procpolis: ");
    std::println(stderr, fmt, std::forward<Args>(args)...);
}

template <typename... Args>
void log_error(std::format_string<Args...> fmt, Args&&... args) {
    std::print(stderr, "procpolis: error: ");
    std::println(stderr, fmt, std::forward<Args>(args)...);
}

} // namespace procpolis::common
