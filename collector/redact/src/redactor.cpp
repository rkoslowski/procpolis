#include <procpolis/redact/redactor.hpp>

#include <algorithm>
#include <array>
#include <cctype>
#include <format>
#include <optional>
#include <ranges>
#include <tuple>
#include <utility>

namespace procpolis::redact {

namespace {

/// The kernel cuts off names of processes after this many bytes.
constexpr std::size_t kCommBytes = 15;
/// Deeper folders are not looked up. Damaged recordings can have folders inside themselves.
constexpr std::size_t kMaxDepth = 4096;

constexpr auto kUnitKinds =
    std::to_array<std::string_view>({".service", ".socket", ".timer", ".target", ".slice", ".scope",
                                     ".path", ".mount", ".automount", ".swap", ".device"});

/// What a file is may stay, because its color in the city comes from it.
constexpr auto kExtensions = std::to_array<std::string_view>(
    {"a",      "bash",  "bmp",    "bz2",   "c",     "cc",   "cfg",  "conf", "cpp",  "css",
     "csv",    "db",    "deb",    "doc",   "docx",  "exe",  "flac", "gif",  "go",   "gz",
     "h",      "hpp",   "html",   "ini",   "iso",   "jar",  "jpeg", "jpg",  "js",   "json",
     "log",    "md",    "mkv",    "mov",   "mp3",   "mp4",  "o",    "odt",  "ogg",  "opus",
     "otf",    "pdf",   "png",    "pptx",  "py",    "rpm",  "rs",   "sh",   "so",   "sql",
     "svg",    "tar",   "tex",    "toml",  "ts",    "ttf",  "txt",  "wav",  "webm", "webp",
     "woff2",  "xls",   "xlsx",   "xml",   "xz",    "yaml", "yml",  "zip",  "zst",  "service",
     "socket", "timer", "target", "slice", "scope", "mount"});

/// Users and groups that every distribution has. Not taken from the recording: anybody can make a
/// user with a low ID.
constexpr auto kSystemUsers = std::to_array<std::string_view>({"root",
                                                               "bin",
                                                               "daemon",
                                                               "adm",
                                                               "lp",
                                                               "sync",
                                                               "shutdown",
                                                               "halt",
                                                               "mail",
                                                               "operator",
                                                               "games",
                                                               "ftp",
                                                               "nobody",
                                                               "dbus",
                                                               "polkitd",
                                                               "avahi",
                                                               "rtkit",
                                                               "colord",
                                                               "sshd",
                                                               "chrony",
                                                               "gdm",
                                                               "sddm",
                                                               "geoclue",
                                                               "tss",
                                                               "wheel",
                                                               "%wheel",
                                                               "audio",
                                                               "video",
                                                               "disk",
                                                               "kvm",
                                                               "render",
                                                               "input",
                                                               "tty",
                                                               "utmp",
                                                               "users",
                                                               "kmem",
                                                               "sys",
                                                               "mem",
                                                               "man",
                                                               "dialout",
                                                               "floppy",
                                                               "tape",
                                                               "cdrom",
                                                               "lock",
                                                               "pipewire",
                                                               "flatpak",
                                                               "fwupd",
                                                               "dnsmasq",
                                                               "systemd-journal",
                                                               "systemd-network",
                                                               "systemd-resolve",
                                                               "systemd-oom",
                                                               "systemd-coredump",
                                                               "systemd-timesync"});

/// Options that say how something is mounted, and not for whom.
constexpr auto kMountOptions = std::to_array<std::string_view>(
    {"rw", "ro", "nosuid", "nodev", "noexec", "noatime", "nodiratime", "relatime", "strictatime",
     "lazytime", "nosymfollow", "idmapped"});

template <std::size_t N>
bool is_one_of(const std::array<std::string_view, N>& list, std::string_view text) {
    return std::ranges::find(list, text) != list.end();
}

bool is_digit(char c) {
    return c >= '0' && c <= '9';
}
bool is_hex(char c) {
    return is_digit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}
bool all_digits(std::string_view text) {
    return !text.empty() && std::ranges::all_of(text, is_digit);
}

/// Counts groups of hexadecimal digits with one kind of separator, as in "00:1b:2c:…" or
/// "10.0.0.1": `groups` in a row are an address.
bool has_address(std::string_view text, char separator, std::size_t groups, std::size_t width,
                 bool (*digit)(char)) {
    std::size_t found = 0;
    std::size_t length = 0;
    for (const char c : text) {
        if (digit(c)) {
            length = std::min(length + 1, width + 1);
            if (length == 1) {
                ++found;
            }
            if (length > width) {
                found = 0;
            } else if (found >= groups) {
                return true;
            }
        } else {
            if (c != separator || length == 0) {
                found = 0;
            }
            length = 0;
        }
    }
    return false;
}

/// The path below one folder, name by name. Keeps slashes as they are.
template <typename Replace>
std::string by_component(std::string_view text, Replace replace) {
    std::string result;
    while (!text.empty()) {
        if (text.front() == '/') {
            result += '/';
            text.remove_prefix(1);
            continue;
        }
        const auto name = text.substr(0, text.find('/'));
        text.remove_prefix(name.size());
        result += replace(name);
    }
    return result;
}

} // namespace

bool is_plain(std::string_view text) {
    constexpr std::size_t kLongest = 200;
    constexpr std::size_t kIdDigits = 12;
    if (text.size() > kLongest || text.contains('@') ||
        !std::ranges::all_of(text, [](char c) { return c >= ' ' && c <= '~'; })) {
        return false;
    }
    std::size_t hex = 0;
    bool with_digit = false;
    for (const char c : text) {
        hex = is_hex(c) ? hex + 1 : 0;
        with_digit = hex > 0 && (with_digit || is_digit(c));
        if (hex >= kIdDigits && with_digit) {
            return false; // a serial number, a hash or a part of a UUID
        }
    }
    return !has_address(text, '.', 4, 3, is_digit) && // IPv4
           !has_address(text, ':', 5, 4, is_hex) &&   // hardware address, IPv6
           !has_address(text, '-', 6, 2, is_hex) &&   // hardware address, as udev writes it
           !text.contains("::");
}

Redactor::Redactor(std::vector<std::string> keep) {
    for (std::string& name : keep) {
        keep_.insert(std::move(name));
    }
}

const std::string& Redactor::placeholder(std::string_view text) {
    if (const auto known = placeholders_.find(text); known != placeholders_.end()) {
        return known->second;
    }
    std::string name =
        std::format("{}name-{}", text.starts_with('.') ? "." : "", placeholders_.size() + 1);
    if (const auto dot = text.rfind('.'); dot != std::string_view::npos && dot > 0) {
        std::string extension{text.substr(dot + 1)};
        std::ranges::transform(extension, extension.begin(),
                               [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        if (is_one_of(kExtensions, extension)) {
            name += '.' + extension;
        }
    }
    return placeholders_.emplace(text, std::move(name)).first->second;
}

std::string Redactor::word(std::string_view text) {
    if (text.empty() || keep_.contains(text) || public_names_.contains(text)) {
        return std::string{text};
    }
    return placeholder(text);
}

std::string Redactor::user(std::string_view text) {
    if (text.empty() || keep_.contains(text) || is_one_of(kSystemUsers, text)) {
        return std::string{text};
    }
    if (text.starts_with('%')) { // a group, in the rules of sudo
        return '%' + placeholder(text.substr(1));
    }
    return placeholder(text);
}

std::string Redactor::path_from(std::vector<const PublicFolder*> way, std::string_view text) {
    if (text.starts_with('/')) {
        way = {&public_paths()};
    }
    return by_component(text, [&](std::string_view name) -> std::string {
        if (name == ".") {
            return ".";
        }
        if (name == "..") {
            if (way.size() > 1) {
                way.pop_back();
            }
            return "..";
        }
        const Step next = step(way.empty() ? nullptr : way.back(), name);
        way.push_back(next.folder);
        return next.is_public || keep_.contains(name) ? std::string{name} : placeholder(name);
    });
}

std::string Redactor::path(std::string_view text) {
    return text.starts_with('/') ? path_from({}, text) : word(text);
}

std::string Redactor::unit(std::string_view text) {
    if (text.empty() || keep_.contains(text) || public_names_.contains(text) || text == "-.slice" ||
        text == "-.mount" || text == "init.scope") {
        return std::string{text};
    }
    const auto dot = text.rfind('.');
    const auto kind = dot == std::string_view::npos ? std::string_view{} : text.substr(dot);
    if (!is_one_of(kUnitKinds, kind)) {
        return placeholder(text);
    }
    const auto stem = text.substr(0, dot);
    // What logind makes: "user-1000.slice", "session-3.scope".
    for (const std::string_view prefix : {"user-", "session-"}) {
        if (stem.starts_with(prefix) && all_digits(stem.substr(prefix.size()))) {
            return std::string{text};
        }
    }
    // "getty@tty1.service" comes from the file "getty@.service".
    if (const auto at = stem.find('@'); at != std::string_view::npos) {
        const auto instance = stem.substr(at + 1);
        const auto before = std::string{stem.substr(0, at + 1)};
        if (!instance.empty() && public_names_.contains(before + std::string{kind})) {
            return before + (all_digits(instance) ? std::string{instance} : word(instance)) +
                   std::string{kind};
        }
    }
    std::string name = placeholder(text);
    return name.ends_with(kind) ? name : name + std::string{kind};
}

std::string Redactor::control_group(std::string_view text) {
    return by_component(text, [&](std::string_view name) { return unit(name); });
}

std::string Redactor::network_interface(std::string_view text) {
    if (text == "lo") {
        return "lo";
    }
    constexpr std::size_t kLongestNumber = 3;
    for (const std::string_view kind :
         {"eth", "wlan", "br", "docker", "podman", "virbr", "tun", "tap", "wg", "bond"}) {
        if (text.starts_with(kind) && all_digits(text.substr(kind.size())) &&
            text.size() <= kind.size() + kLongestNumber) {
            return std::string{text};
        }
    }
    // By slot, such as "enp3s0". Not "enx…": that is the hardware address.
    for (const std::string_view kind : {"eno", "ens", "enp", "wlo", "wls", "wlp", "wwp"}) {
        constexpr std::size_t kLongestSlot = 8;
        const auto slot = text.starts_with(kind) ? text.substr(kind.size()) : std::string_view{};
        if (!slot.empty() && slot.size() <= kLongestSlot && is_digit(slot.front()) &&
            std::ranges::all_of(slot, [](char c) { return is_digit(c) || c == 's' || c == 'f'; })) {
            return std::string{text};
        }
    }
    return word(text);
}

std::string Redactor::label(std::string_view text) {
    // user:role:type:level. Policies are public, but anybody can write a module with own types.
    const auto end = text.find('\0');
    text = text.substr(0, end);
    if (text.empty()) {
        return {};
    }
    std::array<std::string_view, 3> parts;
    std::string_view rest = text;
    for (auto& part : parts) {
        part = rest.substr(0, rest.find(':'));
        rest.remove_prefix(std::min(part.size() + 1, rest.size()));
    }
    const auto [who, role, type] = parts;
    const auto is_name = [](std::string_view name) {
        constexpr std::size_t kLongest = 64;
        return name.size() <= kLongest && std::ranges::all_of(name, [](char c) {
                   return (c >= 'a' && c <= 'z') || is_digit(c) || c == '_';
               });
    };
    constexpr auto kUsers =
        std::to_array<std::string_view>({"system_u", "unconfined_u", "user_u", "staff_u",
                                         "sysadm_u", "guest_u", "xguest_u", "root"});
    if (!role.ends_with("_r") || !type.ends_with("_t") || !is_name(role) || !is_name(type)) {
        return "unknown";
    }
    // The level of a container is a pair of random numbers, and only says which ones are the same.
    const bool level = !rest.empty() && std::ranges::all_of(rest, [](char c) {
        return is_digit(c) || c == 's' || c == 'c' || c == ':' || c == ',' || c == '.' || c == '-';
    });
    return std::format("{}:{}:{}{}{}", is_one_of(kUsers, who) ? who : "user_u", role, type,
                       level ? ":" : "", level ? rest : "");
}

std::string Redactor::address(std::string_view bytes) {
    constexpr std::size_t kV4 = 4;
    constexpr std::size_t kV6 = 16;
    constexpr std::size_t kMappedPrefix = 12;
    std::string result{bytes};
    std::size_t keep = 0;
    if (bytes.size() == kV4) {
        if (bytes.front() == '\x7f') {
            return result; // this computer
        }
        keep = 1;
    } else if (bytes.size() == kV6) {
        const bool low =
            std::ranges::all_of(bytes.substr(0, kV6 - 1), [](char c) { return c == 0; });
        if (low && static_cast<unsigned char>(bytes.back()) <= 1) {
            return result; // any address, or this computer
        }
        const bool mapped = std::ranges::all_of(bytes.substr(0, kMappedPrefix - 2),
                                                [](char c) { return c == 0; }) &&
                            bytes.substr(kMappedPrefix - 2, 2) == "\xff\xff";
        if (mapped) {
            return result.substr(0, kMappedPrefix) + address(bytes.substr(kMappedPrefix));
        }
        keep = 2;
    }
    std::ranges::fill(result | std::views::drop(keep), '\0');
    return result;
}

std::vector<const PublicFolder*> Redactor::way_to(std::uint32_t id) const {
    std::vector<const PublicFolder*> way;
    while (way.size() < kMaxDepth) {
        const auto known = places_.find(id);
        if (known == places_.end()) {
            break;
        }
        way.push_back(known->second.folder);
        id = known->second.parent;
    }
    way.push_back(&public_paths());
    std::ranges::reverse(way);
    return way;
}

Redactor::Place Redactor::place(const proto::FsEntity& entity) {
    const auto hash = std::hash<std::string_view>{}(entity.name);
    const auto known = places_.find(entity.id);
    // Once decided, it stays: what is in a folder that moved keeps its name in the recording too.
    if (known != places_.end() && known->second.parent == entity.parent &&
        known->second.name_hash == hash) {
        return known->second;
    }
    Place place{.parent = entity.parent, .name_hash = hash, .folder = nullptr, .is_public = false};
    if (entity.parent == 0) {
        // The top of a tree. Its name is a whole path.
        const PublicFolder* at = entity.name.starts_with('/') ? &public_paths() : nullptr;
        for (const auto part : std::views::split(entity.name, '/')) {
            if (const std::string_view name{part}; !name.empty()) {
                at = step(at, name).folder;
            }
        }
        place.folder = at;
    } else if (const auto parent = places_.find(entity.parent); parent != places_.end()) {
        const Step next = step(parent->second.folder, entity.name);
        place.folder = next.folder;
        place.is_public = next.is_public;
    }
    places_.insert_or_assign(entity.id, place);
    return place;
}

void Redactor::learn(const proto::Delta& delta) {
    static const PublicFolder* const home = step(&public_paths(), "home").folder;
    for (const proto::FsEntity& entity : delta.changed) {
        const Place at = place(entity);
        if (const auto in = places_.find(entity.parent);
            in != places_.end() && in->second.folder == home && entity.name != "lost+found") {
            people_.emplace(entity.name);
        }
        if (at.folder == nullptr || !at.folder->all || entity.parent == 0) {
            continue;
        }
        constexpr std::uint32_t kExecutable = 0111;
        const bool is_program = (entity.meta.kind == proto::EntityKind::File &&
                                 (entity.meta.mode & kExecutable) != 0) ||
                                !entity.meta.target.empty(); // a link
        const auto dot = entity.name.rfind('.');
        const auto kind = dot == std::string_view::npos ? "" : entity.name.substr(dot);
        if (is_program || is_one_of(kUnitKinds, kind)) {
            public_names_.emplace(entity.name);
            public_names_.emplace(entity.name.substr(0, kCommBytes));
        }
        if (kind == ".service") {
            // Names on the message bus have files such as "org.freedesktop.UPower.service".
            public_names_.emplace(entity.name.substr(0, dot));
        }
    }
    // Who is on this computer, for the leak check.
    for (const proto::Facts& group : delta.facts) {
        if (group.name != "users") {
            continue;
        }
        for (const proto::FactEntry& fact : group.entries) {
            constexpr double kFirstPerson = 1000;
            constexpr double kLastPerson = 60000;
            if (fact.key == "id" && fact.number >= kFirstPerson && fact.number <= kLastPerson) {
                people_.insert(fact.item);
            }
        }
    }
}

void Redactor::entity(proto::FsEntity& entity) {
    const Place at = place(entity);
    proto::FsMeta& meta = entity.meta;
    if (!meta.target.empty()) {
        meta.target = path_from(way_to(entity.parent), meta.target);
    }
    if (entity.parent == 0) {
        // Stored under its own text, so that the view stays valid.
        entity.name = roots_.try_emplace(std::string{entity.name}, path(entity.name)).first->second;
    } else if (!at.is_public && !keep_.contains(entity.name)) {
        entity.name = placeholder(entity.name);
    }
    meta.label = proto::Label::of(label(meta.label.text()));
    std::string xattrs;
    for (const auto part : std::views::split(meta.xattrs, '\0')) {
        const std::string_view name{part};
        if (name.empty()) {
            continue;
        }
        const bool from_kernel = !name.starts_with("user.") && is_plain(name);
        xattrs += from_kernel ? std::string{name} : "user." + placeholder(name);
        xattrs += '\0';
    }
    meta.xattrs = std::move(xattrs);
    if (meta.program && !meta.program->interpreter.empty()) {
        // "/usr/bin/env python3": a path, then arguments.
        std::string result;
        for (const auto part : std::views::split(meta.program->interpreter, ' ')) {
            result += (result.empty() ? "" : " ") + path(std::string_view{part});
        }
        meta.program->interpreter = std::move(result);
    }
}

void Redactor::mount(proto::MountEntry& mount) {
    auto& [id, parent, point, root, fs_type, source, options, read_only, total, free, available,
           fs_read_only] = mount;
    point = path(point);
    root = path(root);
    if (!is_plain(fs_type)) {
        fs_type = "unknown";
    }
    // "/dev/nvme0n1p3" and "tmpfs" stay; names of volumes, servers and shares don't.
    const bool is_disk = std::ranges::any_of(
        std::to_array<std::string_view>({"/dev/sd", "/dev/nvme", "/dev/vd", "/dev/mmcblk",
                                         "/dev/zram", "/dev/loop", "/dev/sr", "/dev/dm-"}),
        [&](std::string_view prefix) {
            constexpr std::size_t kLongest = 16;
            return source.starts_with(prefix) && source.size() <= kLongest &&
                   !std::string_view{source}.substr(prefix.size()).contains('/');
        });
    if (!is_disk && source != fs_type && source != "none") {
        source = path(source);
    }
    std::string kept;
    for (const auto part : std::views::split(options, ',')) {
        if (const std::string_view option{part}; is_one_of(kMountOptions, option)) {
            kept += (kept.empty() ? "" : ",") + std::string{option};
        }
    }
    options = std::move(kept);
}

// The structured bindings below name every field on purpose. Whoever adds one gets an error here,
// and has to decide whether it is private.

void Redactor::process(proto::ProcessEntity& process) {
    auto& [id, parent, program, pid, started, info, tracer, libraries, writable_code] = process;
    auto& [flags, name, command, exe, cwd, root, rights, cgroup, group, session, terminal,
           processors, policy, nice, realtime_priority] = info;
    const bool from_kernel = (flags & proto::ProcessFlags::KernelThread) != proto::ProcessFlags{};
    if (!from_kernel || !is_plain(name)) {
        name = word(name);
    }
    if (!command.empty()) {
        // Only which program, never what it was told.
        std::string_view first{command};
        first = first.substr(0, first.find('\0'));
        first.remove_prefix(std::min(first.rfind('/') + 1, first.size()));
        command = word(first) + '\0';
    }
    exe = path(exe);
    cwd = path(cwd);
    root = path(root);
    cgroup = control_group(cgroup);
    if (!is_plain(processors)) {
        processors.clear();
    }
    if (rights) {
        rights->label = label(rights->label);
    }
}

void Redactor::activity(proto::ProcessActivity& activity) {
    for (auto& [inode, size, name] : activity.memory) {
        name = word(name);
    }
    std::string names;
    for (const auto part : std::views::split(activity.thread_names, '\0')) {
        if (const std::string_view name{part}; !name.empty()) {
            names += word(name) + '\0';
        }
    }
    activity.thread_names = std::move(names);
}

void Redactor::socket(proto::SocketInfo& socket) {
    auto& [id, inode, kind, state, local, local_port, remote, remote_port, path, peer, user,
           receive_queue, send_queue, rtt, retransmits, sent, received] = socket;
    local = address(local);
    remote = address(remote);
    if (kind == proto::SocketKind::Netlink) {
        if (!is_plain(path)) {
            path.clear();
        }
    } else if (path.starts_with('@')) {
        path = '@' + this->path(std::string_view{path}.substr(1));
    } else {
        path = this->path(path);
    }
}

void Redactor::happened(proto::Happened& happened) {
    auto& [starts, ends, lost, denials, signals, lost_signals, accesses] = happened;
    for (auto& [program, path, parent] : starts) {
        path = this->path(path);
    }
    for (auto& [program, path, process, status, lasted] : ends) {
        path = this->path(path);
    }
    for (auto& [process, pid, command, permissions, target_class, source, target, name, permissive,
                from_program] : denials) {
        command = word(command);
        permissions = is_plain(permissions) ? permissions : "";
        target_class = is_plain(target_class) ? target_class : "";
        source = label(source);
        target = label(target);
        name = path(name);
    }
    for (auto& [process, pid, command, program, number, cause, sender, sender_pid, sender_command] :
         signals) {
        command = word(command);
        sender_command = word(sender_command);
    }
}

void Redactor::apply(proto::Delta& delta) {
    if (std::exchange(is_learning_, false)) {
        places_.clear(); // now from the beginning again
    }
    auto& [changed, deleted, coverage, mounts, facts, processes, ended, usage, activities, happened,
           sockets, closed] = delta;
    for (proto::FsEntity& one : changed) {
        entity(one);
    }
    for (const std::uint32_t id : deleted) {
        places_.erase(id);
    }
    if (mounts) {
        std::ranges::for_each(*mounts, [&](auto& one) { mount(one); });
    }
    this->facts(facts);
    std::ranges::for_each(processes, [&](auto& one) { process(one); });
    std::ranges::for_each(activities, [&](auto& one) { activity(one); });
    this->happened(happened);
    std::ranges::for_each(sockets, [&](auto& one) { socket(one); });
}

} // namespace procpolis::redact
