#include <procpolis/proto/label.hpp>
#include <procpolis/sources/xattrs.hpp>

#include "must.hpp"

#include <catch2/catch_test_macros.hpp>

#include <linux/posix_acl.h>
#include <linux/posix_acl_xattr.h>

#include <cstdint>
#include <initializer_list>
#include <string>
#include <tuple>
#include <unordered_set>
#include <vector>

namespace proto = procpolis::proto;
using procpolis::sources::parse_acl;

namespace {

/// The attribute as the kernel stores it, little-endian, on this x86 or arm machine.
std::string
acl_value(std::initializer_list<std::tuple<std::uint16_t, std::uint16_t, std::uint32_t>> entries,
          std::uint32_t version = POSIX_ACL_XATTR_VERSION) {
    std::string value;
    const auto put = [&](auto number) {
        value.append(reinterpret_cast<const char*>(&number), sizeof number); // NOLINT
    };
    put(version);
    for (const auto& [tag, permissions, id] : entries) {
        put(tag);
        put(permissions);
        put(id);
    }
    return value;
}

} // namespace

TEST_CASE("parse_acl reads the entries, and the user or group only where one belongs") {
    const auto entries =
        procpolis::test::must(parse_acl(acl_value({{ACL_USER_OBJ, 6, ACL_UNDEFINED_ID},
                                                   {ACL_USER, 4, 1000},
                                                   {ACL_GROUP_OBJ, 4, ACL_UNDEFINED_ID},
                                                   {ACL_GROUP, 5, 10},
                                                   {ACL_MASK, 5, ACL_UNDEFINED_ID},
                                                   {ACL_OTHER, 0, ACL_UNDEFINED_ID}})));
    using Entry = proto::Acl::Entry;
    CHECK(entries == std::vector<Entry>{{.tag = proto::AclTag::UserObj, .permissions = 6, .id = 0},
                                        {.tag = proto::AclTag::User, .permissions = 4, .id = 1000},
                                        {.tag = proto::AclTag::GroupObj, .permissions = 4, .id = 0},
                                        {.tag = proto::AclTag::Group, .permissions = 5, .id = 10},
                                        {.tag = proto::AclTag::Mask, .permissions = 5, .id = 0},
                                        {.tag = proto::AclTag::Other, .permissions = 0, .id = 0}});
    CHECK(parse_acl(acl_value({})) == std::vector<Entry>{});
}

TEST_CASE("parse_acl rejects what no kernel writes") {
    CHECK_FALSE(parse_acl(""));
    CHECK_FALSE(parse_acl(acl_value({}, 1)));               // another version
    CHECK_FALSE(parse_acl(acl_value({{0, 4, 0}})));         // no tag
    CHECK_FALSE(parse_acl(acl_value({{3, 4, 0}})));         // two tags at once
    CHECK_FALSE(parse_acl(acl_value({{0x40, 4, 0}})));      // a tag beyond ACL_OTHER
    CHECK_FALSE(parse_acl(acl_value({{ACL_OTHER, 8, 0}}))); // more than rwx
    // Cut off anywhere but between entries.
    const std::string whole = acl_value({{ACL_USER, 4, 1000}, {ACL_MASK, 4, 0}});
    for (std::size_t length = 0; length < whole.size(); ++length) {
        const bool between = length >= 4 && (length - 4) % 8 == 0;
        CHECK(parse_acl(whole.substr(0, length)).has_value() == between);
    }
}

TEST_CASE("A label is kept once per text, and texts that are none give the empty label") {
    const auto bin = proto::Label::of("system_u:object_r:bin_t:s0");
    CHECK(bin == proto::Label::of(std::string{"system_u:object_r:bin_t:s0"}));
    CHECK(bin.text() == "system_u:object_r:bin_t:s0");
    CHECK(bin != proto::Label::of("system_u:object_r:usr_t:s0"));
    CHECK(proto::Label::of("").empty());
    CHECK(proto::Label::of(std::string(proto::kMaxLabelBytes + 1, 'x')).empty());
    CHECK_FALSE(proto::Label::of(std::string(proto::kMaxLabelBytes, 'x')).empty());
    CHECK(proto::Label{}.text().empty());
    const std::unordered_set<proto::Label> labels{bin,
                                                  proto::Label::of("system_u:object_r:bin_t:s0")};
    CHECK(labels.size() == 1);
}
