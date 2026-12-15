#pragma once

#include <procpolis/common/result.hpp>

#include <string>
#include <string_view>

namespace procpolis::common {

/// A fresh access token: 256 bits from the kernel's CSPRNG (getrandom), as 64 lowercase hex digits.
[[nodiscard]] Result<std::string> make_token();

/// Compares a candidate against the secret token in time that does not depend on where they
/// differ, so response timing can't reveal how many leading characters were right.
[[nodiscard]] bool tokens_equal(std::string_view candidate, std::string_view secret) noexcept;

} // namespace procpolis::common
