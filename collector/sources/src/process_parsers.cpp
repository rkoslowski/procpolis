#include <procpolis/sources/process_parsers.hpp>

#include "text.hpp"

#include <procpolis/common/parse.hpp>

#include <array>
#include <cstddef>

namespace procpolis::sources {

std::optional<ProcessStat> parse_process_stat(std::string_view text) {
    // "42 (name) S 1 42 …". The name can contain blanks, parentheses and line breaks, so it ends
    // at the last parenthesis of the text, not at the first one.
    const auto open = text.find('(');
    const auto close = text.rfind(')');
    if (open == std::string_view::npos || close == std::string_view::npos || close < open) {
        return std::nullopt;
    }
    constexpr std::size_t kFirst = 3; // the manual counts from 1, and the name is the second field
    std::array<std::string_view, 24 - kFirst + 1> fields;
    auto rest = text.substr(close + 1);
    for (auto& field : fields) {
        field = take_word(rest);
    }
    const auto field = [&](std::size_t number) { return fields.at(number - kFirst); };
    const auto parent = common::parse_decimal<std::uint32_t>(field(4));
    const auto flags = common::parse_decimal<std::uint32_t>(field(9));
    const auto user = common::parse_decimal<std::uint64_t>(field(14));
    const auto system = common::parse_decimal<std::uint64_t>(field(15));
    const auto threads = common::parse_decimal<std::uint32_t>(field(20));
    const auto started = common::parse_decimal<std::uint64_t>(field(22));
    const auto memory = common::parse_decimal<std::uint64_t>(field(24));
    const auto is_letter = [](char c) { return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'); };
    if (field(3).size() != 1 || !is_letter(field(3).front()) || !parent || !flags || !user ||
        !system || !threads || !started || !memory) {
        return std::nullopt;
    }
    constexpr std::uint32_t kKernelThread = 0x00200000; // PF_KTHREAD in linux/sched.h
    return ProcessStat{.name = text.substr(open + 1, close - open - 1),
                       .state = field(3).front(),
                       .parent = *parent,
                       .is_kernel_thread = (*flags & kKernelThread) != 0,
                       .user = *user,
                       .system = *system,
                       .threads = *threads,
                       .started = *started,
                       .memory_pages = *memory};
}

} // namespace procpolis::sources
