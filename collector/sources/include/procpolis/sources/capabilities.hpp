#pragma once

#include <procpolis/proto/messages.hpp>

#include <optional>
#include <string_view>

namespace procpolis::sources {

/// Parses the value of the extended attribute security.capability (struct vfs_cap_data in
/// linux/capability.h). Returns nothing if its version is unknown or its length doesn't fit.
[[nodiscard]] std::optional<proto::Capabilities> parse_capabilities(std::string_view value);

} // namespace procpolis::sources
