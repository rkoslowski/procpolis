#pragma once

#include <procpolis/proto/messages.hpp>

#include <optional>
#include <string_view>
#include <vector>

namespace procpolis::sources {

/// Parses the value of the extended attribute system.posix_acl_access or system.posix_acl_default
/// (linux/posix_acl_xattr.h). Returns nothing if its version is unknown, its length doesn't fit, or
/// an entry has a tag or permissions that no ACL has.
[[nodiscard]] std::optional<std::vector<proto::Acl::Entry>> parse_acl(std::string_view value);

} // namespace procpolis::sources
