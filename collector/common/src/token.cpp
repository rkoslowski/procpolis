#include <procpolis/common/token.hpp>

#include <sys/random.h>

#include <array>
#include <cstddef>
#include <iterator>

namespace procpolis::common {

Result<std::string> make_token() {
    std::array<std::byte, 32> raw{};
    std::size_t filled = 0;
    while (filled < raw.size()) {
        // getrandom() blocks only until the CSPRNG is seeded at boot, then never again.
        const ssize_t n = ::getrandom(std::next(raw.data(), static_cast<std::ptrdiff_t>(filled)),
                                      raw.size() - filled, 0);
        if (n < 0) {
            if (errno == EINTR) {
                continue;
            }
            return fail_errno();
        }
        filled += static_cast<std::size_t>(n);
    }

    constexpr std::string_view kDigits = "0123456789abcdef";
    std::string hex;
    hex.reserve(raw.size() * 2);
    for (const std::byte b : raw) {
        const auto value = std::to_integer<unsigned>(b);
        hex.push_back(kDigits[value >> 4U]);
        hex.push_back(kDigits[value & 0x0FU]);
    }
    return hex;
}

bool tokens_equal(std::string_view candidate, std::string_view secret) noexcept {
    // Walk the whole secret every time and collect differences with OR, instead of returning at
    // the first mismatch. A length mismatch is recorded too, without leaving the loop early.
    unsigned diff = candidate.size() == secret.size() ? 0U : 1U;
    for (std::size_t i = 0; i < secret.size(); ++i) {
        const char c = i < candidate.size() ? candidate[i] : '\0';
        diff |= static_cast<unsigned>(static_cast<unsigned char>(c) ^
                                      static_cast<unsigned char>(secret[i]));
    }
    return diff == 0U;
}

} // namespace procpolis::common
