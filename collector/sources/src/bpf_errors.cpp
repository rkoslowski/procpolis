#include "bpf_errors.hpp"

#include <procpolis/common/result.hpp>

#include <bpf/libbpf.h>

#include <cstdarg>
#include <cstddef>
#include <cstdio>
#include <format>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>

namespace procpolis::sources {

namespace {

/// libbpf only has functions without a context for this, and programs are loaded one after the
/// other, at the start.
std::string& complaints() {
    static std::string text;
    return text;
}

int collect_complaint(libbpf_print_level level, const char* format, va_list args) {
    if (level != LIBBPF_WARN) {
        return 0;
    }
    // Whole: the log of the verifier can be long, and why it refused a program is at its end.
    va_list again;
    va_copy(again, args);
    const int size = std::vsnprintf(nullptr, 0, format, again);
    va_end(again);
    if (size > 0) {
        std::string& text = complaints();
        const auto end = text.size();
        text.resize(end + static_cast<std::size_t>(size) + 1); // vsnprintf adds a NUL
        std::vsnprintf(&text[end], static_cast<std::size_t>(size) + 1, format, args);
        text.pop_back();
    }
    return size;
}

} // namespace

void collect_bpf_complaints() {
    complaints().clear(); // what an earlier load said, which went well, is not about this one
    libbpf_set_print(collect_complaint);
}

std::string explain_bpf_failure(std::string_view what) {
    const std::error_code error = common::last_os_error();
    const auto said = std::exchange(complaints(), {});
    // Without the rights, what libbpf says is only noise: it is the normal case.
    const bool forbidden = error == std::errc::operation_not_permitted;
    return std::format("{}: {}{}{}", what, error.message(), forbidden ? "" : "\n",
                       forbidden ? std::string{} : said);
}

} // namespace procpolis::sources
