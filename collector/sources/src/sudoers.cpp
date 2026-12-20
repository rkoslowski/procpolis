#include <procpolis/sources/sudoers.hpp>

#include "text.hpp"

#include <algorithm>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace procpolis::sources {

namespace {

bool is_digit(char c) {
    return c >= '0' && c <= '9';
}

/// A '#' starts a comment, unless it is part of a user or group ID ("#1000", "%#10").
std::string_view without_comment(std::string_view line) {
    for (std::size_t i = 0; i < line.size(); ++i) {
        if (line[i] == '#' && (i + 1 == line.size() || !is_digit(line[i + 1]))) {
            return line.substr(0, i);
        }
    }
    return line;
}

/// The pieces between commas that are not inside parentheses, trimmed.
std::vector<std::string_view> split_list(std::string_view text) {
    std::vector<std::string_view> result;
    int depth = 0;
    std::size_t start = 0;
    for (std::size_t i = 0; i <= text.size(); ++i) {
        if (i == text.size() || (text[i] == ',' && depth == 0)) {
            if (const auto piece = trim(text.substr(start, i - start)); !piece.empty()) {
                result.push_back(piece);
            }
            start = i + 1;
        } else if (text[i] == '(') {
            ++depth;
        } else if (text[i] == ')') {
            depth = std::max(0, depth - 1);
        }
    }
    return result;
}

/// Whether "(alice, root : wheel)" lets the command run as root. Without a user part, it runs as
/// the one who asks, with another group.
bool covers_root(std::string_view runas) {
    const auto users = runas.substr(0, runas.find(':'));
    if (trim(users).empty()) {
        return runas.find(':') == std::string_view::npos; // "()" is the default: root
    }
    return std::ranges::any_of(split_list(users), [](std::string_view user) {
        return user == "ALL" || user == "root" || user == "#0";
    });
}

/// Cuts off an upper case word with a colon, such as "NOPASSWD:". Empty if there is none.
std::string_view take_tag(std::string_view& spec) {
    std::size_t end = 0;
    while (end < spec.size() && ((spec[end] >= 'A' && spec[end] <= 'Z') || spec[end] == '_')) {
        ++end;
    }
    if (end == 0 || end == spec.size() || spec[end] != ':') {
        return {};
    }
    const auto tag = spec.substr(0, end);
    spec = trim(spec.substr(end + 1));
    return tag;
}

/// Aliases can name aliases, and a careless file can make a circle of them.
constexpr int kMaxAliasDepth = 8;

void add_power(SudoRules& rules, std::string_view who, const SudoRules::Power& power,
               int depth = 0) {
    if (who.starts_with('!') || depth > kMaxAliasDepth) {
        return; // a user that this rule leaves out
    }
    if (const auto alias = rules.user_aliases.find(who); alias != rules.user_aliases.end()) {
        for (const std::string& member : std::vector{alias->second}) { // a copy: rules.who grows
            add_power(rules, member, power, depth + 1);
        }
        return;
    }
    if (rules.who.size() >= SudoRules::kMaxEntries && !rules.who.contains(who)) {
        return;
    }
    auto& known = rules.who[std::string{who}];
    known.everything = known.everything || power.everything;
    known.no_password = known.no_password || power.no_password;
    for (const std::string_view command : split_list(power.commands)) {
        if (known.commands.size() + command.size() + 2 > SudoRules::kMaxCommands) {
            break;
        }
        known.commands += known.commands.empty() ? "" : ", ";
        known.commands += command;
    }
}

/// `who host = (runas) TAGS: command, …`. Only the part for the first hosts is read.
void parse_rule(std::string_view line, SudoRules& rules) {
    const auto equals = line.find('=');
    // "alice, bob  ALL": no blanks around the commas, then the first word is who, the second where.
    std::string left;
    for (const std::string_view piece : split_list(line.substr(0, equals))) {
        left += left.empty() ? "" : ",";
        left += piece;
    }
    std::string_view words{left};
    const auto who = take_word(words);
    if (equals == std::string_view::npos || who.empty() || take_word(words).empty()) {
        return;
    }
    SudoRules::Power power;
    bool as_root = true;
    bool asks = true;
    std::string commands;
    for (auto spec : split_list(line.substr(equals + 1))) {
        if (spec.starts_with('(')) {
            const auto close = spec.find(')');
            if (close == std::string_view::npos) {
                return;
            }
            as_root = covers_root(spec.substr(1, close - 1));
            spec = trim(spec.substr(close + 1));
        }
        // Tags and the run-as user carry over to the next commands of the list.
        for (auto tag = take_tag(spec); !tag.empty(); tag = take_tag(spec)) {
            asks = tag == "NOPASSWD" ? false : tag == "PASSWD" ? true : asks;
        }
        const auto command = trim(spec.substr(0, spec.find(':'))); // ": host = …" is another rule
        if (command == "ALL" && as_root) {
            power.everything = true;
            power.no_password = power.no_password || !asks;
        } else if (!command.empty()) {
            commands += commands.empty() ? "" : ",";
            commands += command;
        }
    }
    power.commands = std::move(commands);
    for (const std::string_view one : split_list(who)) {
        add_power(rules, one, power);
    }
}

/// `User_Alias ADMINS = alice, bob : OTHERS = carol`
void parse_user_aliases(std::string_view definitions, SudoRules& rules) {
    while (!definitions.empty()) {
        auto definition = take_until(definitions, ":");
        const auto name = trim(take_until(definition, "="));
        if (!name.empty() && rules.user_aliases.size() < SudoRules::kMaxEntries) {
            auto& members = rules.user_aliases[std::string{name}];
            for (const std::string_view member : split_list(definition)) {
                if (member != name && members.size() < SudoRules::kMaxEntries) {
                    members.emplace_back(member);
                }
            }
        }
    }
}

} // namespace

void parse_sudoers(std::string_view text, SudoRules& rules) {
    std::string line;
    each_line(text, [&](std::string_view piece) {
        // A backslash at the end continues the line.
        if (piece.ends_with('\\')) {
            line.append(piece.substr(0, piece.size() - 1)).push_back(' ');
            return;
        }
        line += piece;
        std::string_view rest = trim(line);
        for (const auto& [directive, list] :
             {std::pair{"@includedir", &rules.include_dirs},
              std::pair{"#includedir", &rules.include_dirs}, std::pair{"@include", &rules.includes},
              std::pair{"#include", &rules.includes}}) {
            const std::string_view word{directive};
            if (rest.starts_with(word) && rest.size() > word.size() &&
                (rest[word.size()] == ' ' || rest[word.size()] == '\t')) {
                if (list->size() < SudoRules::kMaxEntries) {
                    list->emplace_back(trim(rest.substr(word.size())));
                }
                rest = {};
                break;
            }
        }
        rest = trim(without_comment(rest));
        auto words = rest;
        const auto first = take_word(words);
        if (first == "User_Alias") {
            parse_user_aliases(words, rules);
        } else if (!first.empty() && !first.starts_with("Defaults") && !first.ends_with("_Alias")) {
            parse_rule(rest, rules);
        }
        line.clear();
    });
}

} // namespace procpolis::sources
