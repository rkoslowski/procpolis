#include "user_facts.hpp"

#include "text.hpp"

#include <procpolis/sources/sudoers.hpp>

#include <format>
#include <functional>
#include <set>
#include <string>
#include <string_view>
#include <system_error>
#include <vector>

namespace procpolis::sources {

namespace {

// getpwent() would know more sources, such as a server in the network. But it loads a library for
// each into the program with the most rights, and these files have everyone who runs something
// here.

/// Calls `use` with the name and the rest of every line in all places where `file` can be. Image
/// based systems keep the users of the image in /usr/lib. Like in the system itself, the first one
/// with a name counts.
template <typename Use>
void each_entry(const SystemRoot& root, std::string_view file, Use use) {
    std::set<std::string, std::less<>> seen;
    for (const std::string_view folder : {"etc/", "usr/lib/"}) {
        const auto content = root.read(std::string{folder} + std::string{file});
        each_line(content ? std::string_view{*content} : "", [&](std::string_view line) {
            const auto name = take_until(line, ":");
            // Lines with + or - ask a server of the old kind for more.
            if (name.empty() || name.starts_with('#') || name.starts_with('+') ||
                name.starts_with('-') || !seen.emplace(name).second) {
                return;
            }
            take_until(line, ":"); // the password, which is an x nowadays
            use(name, line);
        });
    }
}

} // namespace

void read_users(const SystemRoot& root, FactList& facts) {
    each_entry(root, "passwd", [&](std::string_view name, std::string_view rest) {
        const auto uid = to_number(take_until(rest, ":"));
        const auto gid = to_number(take_until(rest, ":"));
        if (!uid || !gid) {
            return;
        }
        take_until(rest, ":"); // the name of the person, which is nobody's business
        facts.number(name, "id", *uid);
        facts.number(name, "group", *gid);
        facts.text(name, "home", take_until(rest, ":"));
        facts.text(name, "shell", rest);
    });
    // Users that systemd makes up for as long as a service runs. Each has a file with its name,
    // which only root can read.
    constexpr std::string_view kMadeUp = "run/systemd/dynamic-uid";
    for (const std::string& file : root.list(std::string{kMadeUp})) {
        if (const auto uid = to_number(file)) {
            const auto name = root.read_word(std::format("{}/{}", kMadeUp, file));
            if (!name.empty()) {
                facts.number(name, "id", *uid);
                facts.text(name, "shell", "none: exists only while its service runs");
            }
        }
    }
}

void read_groups(const SystemRoot& root, FactList& facts) {
    each_entry(root, "group", [&](std::string_view name, std::string_view rest) {
        if (const auto gid = to_number(take_until(rest, ":"))) {
            facts.number(name, "id", *gid);
            facts.text(name, "members", rest);
        }
    });
}

void read_sudo(const SystemRoot& root, FactList& facts) {
    // Running `sudo -l -U name` would ask sudo itself, but that is a setuid program, started by the
    // process with the most rights. The files are read instead, as far as their simple lines go.
    constexpr std::size_t kMaxFiles = 64;
    SudoRules rules;
    std::vector<std::string> files{"/etc/sudoers"};
    std::set<std::string, std::less<>> seen;
    for (std::size_t i = 0; i < files.size() && seen.size() < kMaxFiles; ++i) {
        const std::string path = files[i]; // a copy: files grows
        if (!seen.emplace(path).second) {
            continue;
        }
        const auto text = root.read(path.substr(1));
        if (!text) {
            if (i == 0 && text.error() == std::errc::permission_denied) {
                facts.text("", "rules", "readable only by root");
            }
            continue;
        }
        const auto includes = rules.includes.size();
        const auto folders = rules.include_dirs.size();
        parse_sudoers(*text, rules);
        // Relative to the file that names them. Order across files matters only for aliases.
        const auto absolute = [&](const std::string& name) {
            return name.starts_with('/') ? name : path.substr(0, path.rfind('/') + 1) + name;
        };
        for (std::size_t j = includes; j < rules.includes.size(); ++j) {
            files.push_back(absolute(rules.includes[j]));
        }
        for (std::size_t j = folders; j < rules.include_dirs.size(); ++j) {
            const auto folder = absolute(rules.include_dirs[j]);
            for (const std::string& name : root.list(folder.substr(1))) {
                // sudo skips these, so that editor backups and package leftovers don't count.
                if (name.find('.') == std::string::npos && !name.ends_with('~')) {
                    files.push_back(std::format("{}/{}", folder, name));
                }
            }
        }
    }
    for (const auto& [who, power] : rules.who) {
        facts.text(who, "may", power.everything ? "do everything as root" : "run some commands");
        if (power.everything) {
            facts.text(who, "password", power.no_password ? "not asked" : "asked");
        }
        if (!power.commands.empty()) {
            facts.text(who, "commands", power.commands);
        }
    }
}

} // namespace procpolis::sources
