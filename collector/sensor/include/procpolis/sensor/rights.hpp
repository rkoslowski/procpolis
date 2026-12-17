#pragma once

#include <procpolis/common/result.hpp>

namespace procpolis::sensor {

/// Removes a capability (CAP_... from linux/capability.h) from this thread for good, and from all
/// that it starts. No error if it wasn't there.
[[nodiscard]] common::Result<void> give_up(unsigned capability);

} // namespace procpolis::sensor
