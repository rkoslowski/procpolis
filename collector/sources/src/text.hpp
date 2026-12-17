#pragma once

// Small tools for the text files of the kernel.

#include <procpolis/common/parse.hpp>

#include <algorithm>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace procpolis::sources {

inline constexpr std::string_view kSpace = " \t";

// std::views::split would do the same, but its pieces are ranges that have to be turned back into a
// string_view at every use.
/// Cuts off and returns everything before the first of `separators`, and that one with it.
inline std::string_view take_until(std::string_view& rest, std::string_view separators) {
    const auto end = rest.find_first_of(separators);
    const auto piece = rest.substr(0, end);
    rest.remove_prefix(end == std::string_view::npos ? rest.size() : end + 1);
    return piece;
}

/// The next word, however many blanks are before it. Empty at the end.
inline std::string_view take_word(std::string_view& rest) {
    rest.remove_prefix(std::min(rest.find_first_not_of(kSpace), rest.size()));
    return take_until(rest, kSpace);
}

inline std::string_view trim(std::string_view text) {
    const auto first = text.find_first_not_of(" \t\n");
    if (first == std::string_view::npos) {
        return {};
    }
    return text.substr(first, text.find_last_not_of(" \t\n") - first + 1);
}

inline std::optional<double> to_number(std::string_view word) {
    const auto value = common::parse_decimal<std::uint64_t>(word);
    return value ? std::optional{static_cast<double>(*value)} : std::nullopt;
}

/// Calls `use` with every line.
template <typename Use>
void each_line(std::string_view text, Use use) {
    while (!text.empty()) {
        use(take_until(text, "\n"));
    }
}

/// Undoes the kernel's escaping: a blank, tab, newline or backslash in a path is written as a
/// backslash and three octal digits, because blanks separate the fields.
inline std::string unescape(std::string_view text) {
    std::string result;
    while (!text.empty()) {
        const auto is_octal = [](char c) { return c >= '0' && c <= '7'; };
        if (text.size() >= 4 && text[0] == '\\' && text[1] <= '3' &&
            std::ranges::all_of(text.substr(1, 3), is_octal)) {
            result += static_cast<char>((text[1] - '0') * 64 + (text[2] - '0') * 8 + text[3] - '0');
            text.remove_prefix(4);
        } else {
            result += text.front();
            text.remove_prefix(1);
        }
    }
    return result;
}

} // namespace procpolis::sources
