#include <procpolis/sources/sudoers.hpp>

#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

using procpolis::sources::parse_sudoers;
using procpolis::sources::SudoRules;
using Power = SudoRules::Power;

namespace {

const Power kAll{.everything = true, .no_password = false, .commands = {}};
const Power kAllWithoutPassword{.everything = true, .no_password = true, .commands = {}};
Power some(std::string commands) {
    return {.everything = false, .no_password = false, .commands = std::move(commands)};
}

SudoRules parsed(std::string_view text) {
    SudoRules rules;
    parse_sudoers(text, rules);
    return rules;
}

} // namespace

TEST_CASE("sudoers: who may do everything as root, and who isn't asked for a password") {
    const auto rules = parsed(R"(## Comments are comments
Defaults   !visiblepw
Defaults:alice  !requiretty
root	ALL=(ALL) 	ALL
%wheel	ALL=(ALL:ALL)	ALL
# %sudo ALL=(ALL) ALL
carol ALL = NOPASSWD: ALL
#1000 ALL=(root) ALL  # a user by number, then a comment
%#10 ALL=ALL
@includedir /etc/sudoers.d
#include /etc/sudoers.local
)");
    CHECK(rules.who.at("root") == kAll);
    CHECK(rules.who.at("%wheel") == kAll);
    CHECK(rules.who.at("carol") == kAllWithoutPassword);
    CHECK(rules.who.at("#1000") == kAll);
    CHECK(rules.who.at("%#10") == kAll);
    CHECK_FALSE(rules.who.contains("%sudo"));
    CHECK(rules.who.size() == 5);
    CHECK(rules.include_dirs == std::vector<std::string>{"/etc/sudoers.d"});
    CHECK(rules.includes == std::vector<std::string>{"/etc/sudoers.local"});
}

TEST_CASE("sudoers: some commands, or everything as someone else, is not everything") {
    const auto rules =
        parsed("dave ALL=(ALL) /usr/bin/systemctl restart httpd, /usr/bin/journalctl\n"
               "erin ALL=(postgres) ALL\n"
               "frank ALL=(:wheel) ALL\n"
               "gina ALL=(erin) /bin/ls, (root) NOPASSWD: ALL\n"
               "hank ALL=(ALL) ALL : otherhost = NOPASSWD: ALL\n");
    CHECK(rules.who.at("dave") == some("/usr/bin/systemctl restart httpd, /usr/bin/journalctl"));
    CHECK(rules.who.at("erin") == some("ALL"));
    CHECK(rules.who.at("frank") == some("ALL"));
    CHECK(rules.who.at("gina") ==
          Power{.everything = true, .no_password = true, .commands = "/bin/ls"});
    CHECK(rules.who.at("hank") == kAll);
}

TEST_CASE("sudoers: user aliases, lists, continued lines and files that build on each other") {
    SudoRules rules;
    parse_sudoers("User_Alias ADMINS = alice, \\\n  bob : OPS = ADMINS, carol\n", rules);
    parse_sudoers("OPS, dave  ALL = (ALL) ALL\n!eve ALL=ALL\n", rules);
    CHECK(rules.who.at("alice").everything);
    CHECK(rules.who.at("bob").everything);
    CHECK(rules.who.at("carol").everything);
    CHECK(rules.who.at("dave").everything);
    CHECK_FALSE(rules.who.contains("OPS"));
    CHECK_FALSE(rules.who.contains("!eve"));
}

TEST_CASE("sudoers: hostile files end, and stay within their limits") {
    // Aliases in a circle.
    auto rules = parsed("User_Alias A = B\nUser_Alias B = A, x\nA ALL=ALL\n");
    CHECK(rules.who.at("x").everything);
    // No rules at all.
    for (const std::string_view broken :
         {"", "=", "ALL", "a = ALL", "a b", "a b = (ALL", "a b = ()", "#", "\\", "a b = NOPASSWD:",
          "User_Alias", "User_Alias = a", "@include", "@includedir\t", "a,,b c = ,,"}) {
        CAPTURE(broken);
        const auto none = parsed(broken);
        CHECK(std::ranges::all_of(none.who, [](const auto& entry) {
            return !entry.second.everything &&
                   entry.second.commands.size() <= SudoRules::kMaxCommands;
        }));
    }
    std::string many;
    for (int i = 0; i < 3000; ++i) {
        many += "user" + std::to_string(i) + " ALL=/bin/" + std::string(50, 'x') + "\n";
        many += "busy ALL=/bin/" + std::to_string(i) + "\n";
    }
    rules = parsed(many);
    CHECK(rules.who.size() == SudoRules::kMaxEntries);
    CHECK(rules.who.at("busy").commands.size() <= SudoRules::kMaxCommands);
}
