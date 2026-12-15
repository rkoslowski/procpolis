#pragma once

#include <charconv>
#include <concepts>
#include <iterator>
#include <optional>
#include <string_view>
#include <system_error>

namespace procpolis::common {

/// Parses `text` as a plain decimal number: digits only, no sign, no spaces, no prefix, and it
/// must fit in T. Anything else is nullopt.
///
/// Why std::from_chars and not std::stoi or strtol: it never allocates, never throws, ignores the
/// locale and reports exactly where parsing stopped, which is what untrusted input needs.
template <std::unsigned_integral T>
[[nodiscard]] std::optional<T> parse_decimal(std::string_view text) noexcept {
    if (text.empty()) {
        return std::nullopt;
    }
    const char* const first = text.data();
    const char* const last = std::next(first, std::ssize(text));
    T value{};
    const auto [end, error] = std::from_chars(first, last, value);
    if (error != std::errc{} || end != last) {
        return std::nullopt;
    }
    return value;
}

} // namespace procpolis::common
