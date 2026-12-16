#include "user_facts.hpp"

#include "text.hpp"

#include <format>
#include <functional>
#include <set>
#include <string>
#include <string_view>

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

} // namespace procpolis::sources
