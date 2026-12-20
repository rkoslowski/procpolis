#pragma once

#include <cstdio>
#include <format>
#include <mutex>
#include <print>
#include <string>
#include <string_view>
#include <utility>

namespace procpolis::common {

namespace detail {

/// One whole line at a time: the sensor's threads log at the same moments, and std::print to a
/// FILE* writes in pieces that two threads could mix (ThreadSanitizer saw them race).
inline void write_line(std::string_view prefix, const std::string& text) {
    static std::mutex lock;
    const std::scoped_lock held{lock};
    std::println(stderr, "{}{}", prefix, text);
}

} // namespace detail

/// Minimal logging to stderr. Never pass tokens, command lines or other untrusted text that hasn't
/// been sanitized: a header value printed raw can carry terminal escape sequences (CLAUDE.md).
template <typename... Args>
void log_info(std::format_string<Args...> fmt, Args&&... args) {
    detail::write_line("procpolis: ", std::format(fmt, std::forward<Args>(args)...));
}

template <typename... Args>
void log_error(std::format_string<Args...> fmt, Args&&... args) {
    detail::write_line("procpolis: error: ", std::format(fmt, std::forward<Args>(args)...));
}

} // namespace procpolis::common
