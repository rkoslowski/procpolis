#include <procpolis/redact/leak_check.hpp>

#include <algorithm>
#include <cctype>
#include <ranges>

namespace procpolis::redact {

namespace {

char lower(char c) {
    return static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
}
bool is_letter(char c) {
    return std::isalnum(static_cast<unsigned char>(c)) != 0;
}

} // namespace

bool contains_word(std::string_view text, std::string_view word) {
    constexpr std::size_t kShort = 3;
    if (word.empty()) {
        return false;
    }
    while (text.size() >= word.size()) {
        const auto found = std::ranges::search(text, word, {}, lower, lower);
        if (found.empty()) {
            return false;
        }
        const auto at = static_cast<std::size_t>(found.begin() - text.begin());
        const auto end = at + word.size();
        const bool alone =
            (at == 0 || !is_letter(text[at - 1])) && (end == text.size() || !is_letter(text[end]));
        if (word.size() > kShort || alone) {
            return true;
        }
        text.remove_prefix(at + 1);
    }
    return false;
}

LeakCheck::LeakCheck(const std::vector<std::string>& denied) {
    std::ranges::copy_if(denied, std::back_inserter(denied_),
                         [](const std::string& word) { return !word.empty(); });
}

void LeakCheck::text(std::string_view where, std::string_view text) {
    if (std::ranges::any_of(denied_,
                            [&](const std::string& word) { return contains_word(text, word); })) {
        const auto known = found_.find(where);
        if (known != found_.end()) {
            ++known->second;
        } else {
            found_.emplace(where, 1);
        }
    }
}

void LeakCheck::look(const proto::Delta& delta) {
    for (const proto::FsEntity& file : delta.changed) {
        text("names of files", file.name);
        text("targets of links", file.meta.target);
        text("labels of files", file.meta.label.text());
        text("attributes of files", file.meta.xattrs);
        if (file.meta.program) {
            text("interpreters", file.meta.program->interpreter);
        }
    }
    if (delta.mounts) {
        for (const proto::MountEntry& mount : *delta.mounts) {
            for (const auto& one :
                 {mount.point, mount.root, mount.fs_type, mount.source, mount.options}) {
                text("mounts", one);
            }
        }
    }
    for (const proto::Facts& group : delta.facts) {
        const std::string where = "facts: " + group.name;
        text(where, group.name);
        for (const proto::FactEntry& fact : group.entries) {
            text(where, fact.item);
            text(where, fact.key);
            text(where, fact.text);
        }
    }
    for (const proto::ProcessEntity& process : delta.processes) {
        const proto::ProcessInfo& info = process.info;
        text("names of processes", info.name);
        text("commands", info.command);
        text("control groups of processes", info.cgroup);
        for (const auto& one : {info.exe, info.cwd, info.root}) {
            text("paths of processes", one);
        }
        text("processors of processes", info.processors);
        if (const auto& rights = info.rights; rights.has_value()) {
            text("labels of processes", rights->label);
        }
    }
    for (const proto::ProcessActivity& activity : delta.activities) {
        text("names of threads", activity.thread_names);
        for (const proto::MemoryFile& memory : activity.memory) {
            text("shared memory", memory.name);
        }
    }
    for (const proto::SocketInfo& socket : delta.sockets) {
        text("sockets", socket.path);
    }
    const proto::Happened& happened = delta.happened;
    for (const proto::Start& start : happened.starts) {
        text("started programs", start.path);
    }
    for (const proto::End& end : happened.ends) {
        text("ended programs", end.path);
    }
    for (const proto::Denial& denial : happened.denials) {
        for (const auto& one : {denial.command, denial.permissions, denial.target_class,
                                denial.source, denial.target, denial.name}) {
            text("denials", one);
        }
    }
    for (const proto::Signal& signal : happened.signals) {
        text("signals", signal.command);
        text("signals", signal.sender_command);
    }
}

} // namespace procpolis::redact
