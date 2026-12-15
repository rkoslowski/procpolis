#include <procpolis/sources/capabilities.hpp>

#include <endian.h>
#include <linux/capability.h>

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace procpolis::sources {

// The attribute is a few little-endian 32-bit words: the version and a flag, then the lower halves
// of both masks, then the upper halves, then (version 3 only) the user that is root in the
// container. libcap parses the same, but it is one more dependency for 20 lines.
std::optional<proto::Capabilities> parse_capabilities(std::string_view value) {
    // Copied word by word: the buffer has no particular alignment.
    const auto word = [&](std::size_t index) {
        std::uint32_t raw{};
        std::memcpy(&raw, value.substr(index * sizeof raw, sizeof raw).data(), sizeof raw);
        return std::uint64_t{le32toh(raw)};
    };
    // Version 1 (a single 32-bit mask) is left out: the kernel no longer hands it out.
    if (value.size() != XATTR_CAPS_SZ_2 && value.size() != XATTR_CAPS_SZ_3) {
        return std::nullopt;
    }
    const bool has_root = value.size() == XATTR_CAPS_SZ_3;
    const std::uint64_t magic = word(0);
    if ((magic & VFS_CAP_REVISION_MASK) != (has_root ? VFS_CAP_REVISION_3 : VFS_CAP_REVISION_2)) {
        return std::nullopt;
    }
    return proto::Capabilities{
        .permitted = word(1) | word(3) << 32U,
        .inheritable = word(2) | word(4) << 32U,
        .root_uid = has_root ? static_cast<std::uint32_t>(word(5)) : 0,
        .effective = (magic & VFS_CAP_FLAGS_EFFECTIVE) != 0,
    };
}

} // namespace procpolis::sources
