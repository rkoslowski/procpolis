// What may stay of the facts: the allow-list of groups, and of the texts in them.

#include <procpolis/redact/redactor.hpp>

#include <algorithm>
#include <cstdint>
#include <initializer_list>
#include <ranges>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace procpolis::redact {

namespace {

enum class Rule : std::uint8_t {
    /// Written by the kernel, the maker of the hardware or us. Stays if it is_plain().
    Plain,
    /// A list of such texts, one letter each: the settings of the kernel.
    Switch,
    Word,
    Words,
    Path,
    /// Something that is a path or a unit.
    Unit,
    Units,
    ControlGroup,
    User,
    Users,
    Interface,
};

struct Text {
    // With a constructor, so that the table below can leave out the names of the fields.
    constexpr Text(std::string_view of_key, Rule by = Rule::Plain) : key{of_key}, rule{by} {}

    std::string_view key;
    Rule rule;
};

struct Group {
    std::string_view name;
    Rule item{Rule::Plain};
    /// Other texts are left out. Numbers stay: they are measurements.
    std::vector<Text> texts;
};

/// A group that isn't here is left out, and the tool says so. Left out on purpose, although we know
/// them: addresses, routes, routing rules, neighbors, firewall rules by address, networks of Wi-Fi,
/// messages of the journal, the command line of the kernel, commands of sudo, folders and ports of
/// containers, and who logged in from where.
const std::vector<Group>& groups() {
    static const std::vector<Group> all_groups{
        {.name = "audit", .texts = {}},
        {.name = "block devices",
         .texts = {{"behind"},
                   {"compression"},
                   {"connected by"},
                   {"filesystem"},
                   {"kind"},
                   {"medium"},
                   {"model"},
                   {"on"},
                   {"read-only"},
                   {"removable"},
                   {"scheduler"}}},
        {.name = "boot", .texts = {{"state"}}},
        {.name = "boot entries", .item = Rule::Word, .texts = {{"title"}, {"version"}}},
        {.name = "bus names", .item = Rule::Word, .texts = {}},
        {.name = "cameras and microphones", .texts = {{"kind"}, {"name", Rule::Word}}},
        {.name = "clock", .texts = {{"source"}, {"synchronized"}, {"state"}}},
        {.name = "container images", .item = Rule::Word, .texts = {{"kind"}}},
        {.name = "containers",
         .item = Rule::Word,
         .texts = {{"image", Rule::Word},
                   {"image ID", Rule::Word},
                   {"joined namespaces"},
                   {"kind"},
                   {"name", Rule::Word},
                   {"network"},
                   {"own namespaces"},
                   {"privileged"},
                   {"seccomp"},
                   {"unit", Rule::Unit}}},
        {.name = "control groups",
         .item = Rule::ControlGroup,
         .texts = {{"frozen"}, {"may use processors"}}},
        {.name = "cpu", .texts = {}},
        {.name = "crashes", .item = Rule::Path, .texts = {{"signal"}, {"unit", Rule::Unit}}},
        {.name = "disk traffic", .texts = {}},
        {.name = "energy", .texts = {{"energy"}}},
        {.name = "file locks", .item = Rule::Path, .texts = {{"kind"}}},
        {.name = "firewall",
         .item = Rule::Word,
         .texts = {{"default"}, {"masquerade"}, {"rules"}, {"interfaces", Rule::Interface}}},
        {.name = "firmware", .texts = {{"date"}, {"embedded controller"}, {"vendor"}, {"version"}}},
        {.name = "firmware updates", .item = Rule::Word, .texts = {{"update"}, {"version"}}},
        {.name = "flatpak apps",
         .item = Rule::Word,
         .texts = {{"devices"}, {"runtime", Rule::Word}, {"shared"}, {"sockets"}}},
        {.name = "free blocks", .texts = {}},
        {.name = "gpus", .texts = {{"device"}, {"displays"}, {"driver"}, {"firmware"}, {"power"}}},
        {.name = "groups", .item = Rule::User, .texts = {{"members", Rule::Users}}},
        {.name = "hotplug", .texts = {{"kind"}, {"name", Rule::Word}}},
        {.name = "images", .item = Rule::Word, .texts = {{"state"}, {"system"}, {"version"}}},
        {.name = "input devices", .texts = {{"kind"}, {"name", Rule::Word}}},
        {.name = "installed apps",
         .item = Rule::Word,
         .texts = {{"add-ons", Rule::Words},
                   {"branch"},
                   {"devices"},
                   {"id", Rule::Word},
                   {"kind"},
                   {"made for", Rule::Word},
                   {"runtime", Rule::Word},
                   {"shared"},
                   {"sockets"},
                   {"version"}}},
        {.name = "interfaces",
         .item = Rule::Interface,
         .texts =
             {{"eBPF packet filter (XDP)"}, {"kind"}, {"part of", Rule::Interface}, {"state"}}},
        {.name = "interrupts", .texts = {{"device"}}},
        {.name = "journal", .item = Rule::Unit, .texts = {{"last priority"}}},
        {.name = "kernel",
         .texts = {{"architecture"},
                   {"frequency driver"},
                   {"governor"},
                   {"huge pages"},
                   {"idle driver"},
                   {"release"},
                   {"scheduler"},
                   {"version"}}},
        {.name = "kernel config", .texts = {{"value", Rule::Switch}}},
        {.name = "kernel crashes", .texts = {}},
        {.name = "livepatches", .item = Rule::Word, .texts = {{"state"}}},
        {.name = "lives", .texts = {}},
        {.name = "load", .texts = {}},
        {.name = "memory", .texts = {}},
        {.name = "modules", .texts = {{"state"}, {"taint"}, {"used by"}}},
        {.name = "paging", .texts = {}},
        {.name = "pci devices",
         .texts = {{"IOMMU group"},
                   {"behind"},
                   {"class"},
                   {"driver"},
                   {"kind"},
                   {"model"},
                   {"module"},
                   {"vendor"}}},
        {.name = "power", .texts = {{"status"}, {"type"}}},
        {.name = "pressure", .texts = {}},
        {.name = "processors",
         .texts = {{"L3 cache shared by"},
                   {"frequency driver"},
                   {"governor"},
                   {"idle driver"},
                   {"name"},
                   {"online"},
                   {"scheduler"},
                   {"shares a core with"}}},
        {.name = "run queues", .texts = {{"scheduler"}}},
        {.name = "scheduled jobs", .item = Rule::Path, .texts = {}},
        {.name = "security", .texts = {{"security chip (TPM)"}, {"value"}}},
        {.name = "security modules", .texts = {}},
        {.name = "sensors", .texts = {}},
        {.name = "sessions",
         .texts = {{"class"},
                   {"kind"},
                   {"logged in through"},
                   {"scope", Rule::Unit},
                   {"seat"},
                   {"state"},
                   {"terminal"},
                   {"user", Rule::User}}},
        {.name = "slab caches", .texts = {}},
        {.name = "softirqs", .texts = {}},
        {.name = "software folders", .item = Rule::Path, .texts = {{"kind"}}},
        {.name = "sudo", .item = Rule::User, .texts = {{"may"}, {"password"}, {"rules"}}},
        {.name = "swap", .item = Rule::Path, .texts = {{"algorithm"}, {"type"}}},
        {.name = "system calls", .texts = {}},
        {.name = "units",
         .item = Rule::Unit,
         .texts = {{"after", Rule::Units},
                   {"catches up"},
                   {"defined in", Rule::Path},
                   {"job"},
                   {"load"},
                   {"needs", Rule::Units},
                   {"processes"},
                   {"protected"},
                   {"rights"},
                   {"runs as", Rule::User},
                   {"starts", Rule::Units},
                   {"state"},
                   {"sub state"},
                   {"unprotected"},
                   {"wanted by", Rule::Units},
                   {"wants", Rule::Units}}},
        {.name = "usb devices",
         .texts = {{"behind"},
                   {"class"},
                   {"driver"},
                   {"kind"},
                   {"model", Rule::Word},
                   {"module"},
                   {"removable"}}},
        {.name = "users",
         .item = Rule::User,
         .texts = {{"home", Rule::Path}, {"shell", Rule::Path}}},
        {.name = "vulnerabilities", .texts = {{"state"}}},
    };
    return all_groups;
}

/// Our own words for a user or a shell that isn't one.
bool is_ours(std::string_view text) {
    return text == "a user made up for it" || text == "none: exists only while its service runs";
}

template <typename Replace>
std::string each(std::string_view list, std::string_view separator, Replace replace) {
    std::string result;
    for (const auto part : std::views::split(list, separator)) {
        result += (result.empty() ? "" : std::string{separator}) + replace(std::string_view{part});
    }
    return result;
}

std::string redacted(Redactor& redactor, Rule rule, std::string_view text) {
    if (is_ours(text)) {
        return std::string{text};
    }
    switch (rule) {
    case Rule::Plain:
        return is_plain(text) ? std::string{text} : redactor.word(text);
    case Rule::Switch:
        return text.size() == 1 ? std::string{text} : std::string{};
    case Rule::Word:
        return redactor.word(text);
    case Rule::Words:
        return each(text, ", ", [&](auto part) { return redactor.word(part); });
    case Rule::Path:
        return redactor.path(text);
    case Rule::Unit:
        return redactor.unit(text);
    case Rule::Units:
        return each(text, ", ", [&](auto part) { return redactor.unit(part); });
    case Rule::ControlGroup:
        return redactor.control_group(text);
    case Rule::User:
        return redactor.user(text);
    case Rule::Users: // as in /etc/group
        return each(text, ",", [&](auto part) { return redactor.user(part); });
    case Rule::Interface:
        return each(text, ", ", [&](auto part) { return redactor.network_interface(part); });
    }
    return {};
}

} // namespace

bool Redactor::fact(std::string_view group, proto::FactEntry& fact) {
    const auto rules = std::ranges::find(groups(), group, &Group::name);
    if (rules == groups().end()) {
        return false;
    }
    if (!fact.text.empty()) {
        const auto rule = std::ranges::find(rules->texts, std::string_view{fact.key}, &Text::key);
        if (rule == rules->texts.end()) {
            return false;
        }
        fact.text = redacted(*this, rule->rule, fact.text);
        if (fact.text.empty()) {
            return false; // without its text it would be the number 0
        }
    } else if (!is_plain(fact.key)) {
        return false;
    }
    fact.item = redacted(*this, rules->item, fact.item);
    return true;
}

void Redactor::facts(std::vector<proto::Facts>& list) {
    std::erase_if(list, [&](const proto::Facts& group) {
        const bool is_unknown = std::ranges::find(groups(), std::string_view{group.name},
                                                  &Group::name) == groups().end();
        if (is_unknown && unknown_groups_.size() < kMaxUnknownGroups) {
            unknown_groups_.insert(group.name);
        }
        return is_unknown;
    });
    for (proto::Facts& group : list) {
        std::erase_if(group.entries,
                      [&](proto::FactEntry& entry) { return !fact(group.name, entry); });
    }
}

} // namespace procpolis::redact
