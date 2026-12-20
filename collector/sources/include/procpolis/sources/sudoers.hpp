#pragma once

#include <cstddef>
#include <functional>
#include <map>
#include <string>
#include <string_view>
#include <vector>

namespace procpolis::sources {

/// What sudo allows, from the simple lines of /etc/sudoers and the files it includes. The grammar
/// of sudoers(5) is large; this understands rules of the form `who host = (runas) TAGS: commands`
/// and user aliases. Host aliases and hosts are ignored (one machine), as are Defaults. A rule that
/// uses something else counts as "some commands", never as nothing.
struct SudoRules {
    struct Power {
        /// ALL commands, as root: as good as being root.
        bool everything{};
        /// NOPASSWD on that rule.
        bool no_password{};
        /// Up to kMaxCommands characters of the commands of the other rules.
        std::string commands;

        bool operator==(const Power&) const = default;
    };
    static constexpr std::size_t kMaxCommands = 300;
    static constexpr std::size_t kMaxEntries = 1000;

    /// By who, as sudoers names them: "alice", "%wheel", "#1000", "%#10", or "ALL" for everyone.
    std::map<std::string, Power, std::less<>> who;
    std::map<std::string, std::vector<std::string>, std::less<>> user_aliases;
    /// From @include and @includedir (or #include, #includedir), as written.
    std::vector<std::string> includes;
    std::vector<std::string> include_dirs;
};

/// Adds the rules of one file. Call it for each file in order: aliases carry over.
void parse_sudoers(std::string_view text, SudoRules& rules);

} // namespace procpolis::sources
