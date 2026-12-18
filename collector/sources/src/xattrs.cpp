#include <procpolis/sources/xattrs.hpp>

#include <endian.h>
#include <linux/posix_acl.h>
#include <linux/posix_acl_xattr.h>

#include <array>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <utility>

namespace procpolis::sources {

// A little-endian 32-bit version, then entries of 8 bytes: tag and permissions (16 bits each) and
// the user or group (32 bits). libacl parses the same, but it is one more dependency for 30 lines.
std::optional<std::vector<proto::Acl::Entry>> parse_acl(std::string_view value) {
    constexpr std::size_t kHeader = sizeof(posix_acl_xattr_header);
    constexpr std::size_t kEntry = sizeof(posix_acl_xattr_entry);
    if (value.size() < kHeader || (value.size() - kHeader) % kEntry != 0) {
        return std::nullopt;
    }
    // Copied piece by piece: the buffer has no particular alignment.
    const auto read = [&]<typename T>(std::size_t offset, T /*type*/) {
        std::array<char, sizeof(T)> raw{};
        value.copy(raw.data(), raw.size(), offset);
        return std::bit_cast<T>(raw);
    };
    if (le32toh(read(0, std::uint32_t{})) != POSIX_ACL_XATTR_VERSION) {
        return std::nullopt;
    }
    std::vector<proto::Acl::Entry> entries;
    entries.reserve((value.size() - kHeader) / kEntry);
    for (std::size_t offset = kHeader; offset < value.size(); offset += kEntry) {
        const std::uint16_t tag = le16toh(read(offset, std::uint16_t{}));
        const std::uint16_t permissions = le16toh(read(offset + 2, std::uint16_t{}));
        const std::uint32_t id = le32toh(read(offset + 4, std::uint32_t{}));
        // The six tags are single bits, from ACL_USER_OBJ (1) to ACL_OTHER (0x20).
        if (!std::has_single_bit(tag) || tag > ACL_OTHER || permissions > 7) {
            return std::nullopt;
        }
        const bool named = tag == ACL_USER || tag == ACL_GROUP;
        entries.push_back({.tag = static_cast<proto::AclTag>(tag),
                           .permissions = static_cast<std::uint8_t>(permissions),
                           .id = named ? id : 0}); // the others hold ACL_UNDEFINED_ID
    }
    return entries;
}

} // namespace procpolis::sources
