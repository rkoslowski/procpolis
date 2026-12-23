#include <procpolis/common/log.hpp>
#include <procpolis/sources/units.hpp>

#include "repeat.hpp"

#include <ctime>
#include <linux/capability.h>
#include <systemd/sd-bus.h>

#include <algorithm>
#include <array>
#include <bit>
#include <format>
#include <map>
#include <memory>
#include <optional>
#include <string_view>
#include <type_traits>
#include <utility>
#include <variant>

// sd-bus from libsystemd, not a D-Bus client of our own as for netlink: D-Bus has authentication,
// a type system and a broker's rules, which libsystemd already gets right on every host with
// systemd. It parses and checks every message before we read a typed value from it.

namespace procpolis::sources {

namespace {

constexpr const char* kSystemd = "org.freedesktop.systemd1";
constexpr const char* kLogind = "org.freedesktop.login1";
constexpr const char* kLogindPath = "/org/freedesktop/login1";
constexpr const char* kLogindManager = "org.freedesktop.login1.Manager";
constexpr const char* kSession = "org.freedesktop.login1.Session";
constexpr const char* kManagerPath = "/org/freedesktop/systemd1";
// The broker itself answers under this name.
constexpr const char* kBroker = "org.freedesktop.DBus";
constexpr const char* kBrokerPath = "/org/freedesktop/DBus";
constexpr const char* kFirewall = "org.fedoraproject.FirewallD1";
constexpr const char* kFwupd = "org.freedesktop.fwupd";
constexpr const char* kFirewallPath = "/org/fedoraproject/FirewallD1";
constexpr const char* kFirewallZone = "org.fedoraproject.FirewallD1.zone";
constexpr const char* kManager = "org.freedesktop.systemd1.Manager";
constexpr const char* kUnit = "org.freedesktop.systemd1.Unit";
constexpr const char* kService = "org.freedesktop.systemd1.Service";
constexpr const char* kTimer = "org.freedesktop.systemd1.Timer";
constexpr const char* kSocket = "org.freedesktop.systemd1.Socket";
constexpr const char* kProperties = "org.freedesktop.DBus.Properties";

/// Details older than this are read again, so a changed unit file shows without a change of state.
constexpr std::chrono::minutes kDetailsAge{5};

constexpr std::array kShownKinds{std::string_view{".service"}, std::string_view{".scope"},
                                 std::string_view{".timer"}, std::string_view{".socket"}};

std::error_code bus_error(int r) {
    return {-r, std::system_category()};
}

struct MessageUnref {
    void operator()(sd_bus_message* message) const noexcept { sd_bus_message_unref(message); }
};
using Message = std::unique_ptr<sd_bus_message, MessageUnref>;

/// sd_bus_error owns the text of an error; this frees it.
struct BusError {
    sd_bus_error error{}; // what SD_BUS_ERROR_NULL is, without its C compound literal
    BusError() = default;
    BusError(const BusError&) = delete;
    BusError& operator=(const BusError&) = delete;
    BusError(BusError&&) = delete;
    BusError& operator=(BusError&&) = delete;
    ~BusError() { sd_bus_error_free(&error); }
};

template <typename>
struct MemberOf;
template <typename Class, typename Type>
struct MemberOf<Type Class::*> {
    using Of = Class;
    using Is = Type;
};

/// Calls each step until one fails, as sd-bus says by a negative errno. Returns what the last
/// step that ran returned.
template <typename... Steps>
int in_order(Steps... steps) {
    int r = 0;
    (void)(... && ((r = steps()) >= 0));
    return r;
}

/// Reads one string. Returns what sd-bus returns: 0 at the end of an array.
int read_value(sd_bus_message* message, std::string& into) {
    const char* text = nullptr;
    const int r = sd_bus_message_read_basic(message, 's', static_cast<void*>(&text));
    if (r > 0) {
        into = text;
    }
    return r;
}

int read_value(sd_bus_message* message, std::uint64_t& into) {
    return sd_bus_message_read_basic(message, 't', &into);
}

int read_value(sd_bus_message* message, std::uint32_t& into) {
    return sd_bus_message_read_basic(message, 'u', &into);
}

int read_value(sd_bus_message* message, bool& into) {
    int value = 0; // D-Bus booleans are four bytes
    const int r = sd_bus_message_read_basic(message, 'b', &value);
    if (r > 0) {
        into = value != 0;
    }
    return r;
}

/// Appends, so that two properties can fill one list (Requires= and BindsTo=).
int read_value(sd_bus_message* message, std::vector<std::string>& into) {
    int r = sd_bus_message_enter_container(message, 'a', "s");
    if (r < 0) {
        return r;
    }
    std::string text;
    while ((r = read_value(message, text)) > 0) {
        into.push_back(std::move(text));
    }
    return r < 0 ? r : sd_bus_message_exit_container(message);
}

int read_value(sd_bus_message* message, NameList& into) {
    return in_order([&] { return sd_bus_message_enter_container(message, 'r', "bas"); },
                    [&] { return read_value(message, into.allowed); },
                    [&] { return read_value(message, into.names); },
                    [&] { return sd_bus_message_exit_container(message); });
}

/// Reads an array of pairs of strings, a(ss), into the two members of a struct.
template <auto First, auto Second>
int read_pairs(sd_bus_message* message, std::vector<typename MemberOf<decltype(First)>::Of>& into) {
    int r = sd_bus_message_enter_container(message, 'a', "(ss)");
    if (r < 0) {
        return r;
    }
    while ((r = sd_bus_message_enter_container(message, 'r', "ss")) > 0) {
        typename MemberOf<decltype(First)>::Of pair;
        r = in_order([&] { return read_value(message, pair.*First); },
                     [&] { return read_value(message, pair.*Second); },
                     [&] { return sd_bus_message_exit_container(message); });
        if (r < 0) {
            return r;
        }
        into.push_back(std::move(pair));
    }
    return r < 0 ? r : sd_bus_message_exit_container(message);
}

int read_value(sd_bus_message* message, std::vector<DeviceRule>& into) {
    return read_pairs<&DeviceRule::device, &DeviceRule::access>(message, into);
}

int read_value(sd_bus_message* message, std::vector<Listen>& into) {
    return read_pairs<&Listen::kind, &Listen::address>(message, into);
}

int read_value(sd_bus_message* message, std::vector<PortRule>& into) {
    return read_pairs<&PortRule::port, &PortRule::protocol>(message, into);
}

int read_value(sd_bus_message* message, std::vector<CalendarRule>& into) {
    int r = sd_bus_message_enter_container(message, 'a', "(sst)");
    if (r < 0) {
        return r;
    }
    while ((r = sd_bus_message_enter_container(message, 'r', "sst")) > 0) {
        CalendarRule rule;
        r = in_order([&] { return read_value(message, rule.base); },
                     [&] { return read_value(message, rule.spec); },
                     [&] { return read_value(message, rule.next); },
                     [&] { return sd_bus_message_exit_container(message); });
        if (r < 0) {
            return r;
        }
        into.push_back(std::move(rule));
    }
    return r < 0 ? r : sd_bus_message_exit_container(message);
}

int read_value(sd_bus_message* message, std::vector<MonotonicRule>& into) {
    int r = sd_bus_message_enter_container(message, 'a', "(stt)");
    if (r < 0) {
        return r;
    }
    while ((r = sd_bus_message_enter_container(message, 'r', "stt")) > 0) {
        MonotonicRule rule;
        r = in_order([&] { return read_value(message, rule.base); },
                     [&] { return read_value(message, rule.after); },
                     [&] { return read_value(message, rule.next); },
                     [&] { return sd_bus_message_exit_container(message); });
        if (r < 0) {
            return r;
        }
        into.push_back(std::move(rule));
    }
    return r < 0 ? r : sd_bus_message_exit_container(message);
}

/// The D-Bus type of what read_value reads into a T.
template <typename T>
constexpr const char* kSignature = nullptr;
template <>
constexpr const char* kSignature<std::string> = "s";
template <>
constexpr const char* kSignature<std::uint64_t> = "t";
template <>
constexpr const char* kSignature<bool> = "b";
template <>
constexpr const char* kSignature<std::vector<std::string>> = "as";
template <>
constexpr const char* kSignature<NameList> = "(bas)";
template <>
constexpr const char* kSignature<std::vector<DeviceRule>> = "a(ss)";
template <>
constexpr const char* kSignature<std::vector<Listen>> = "a(ss)";
template <>
constexpr const char* kSignature<std::vector<PortRule>> = "a(ss)";

/// A property, and where it goes in a struct of Details.
template <typename Details>
struct Property {
    std::string_view name;
    const char* signature = nullptr;
    int (*read)(sd_bus_message*, Details&) = nullptr;
};

/// The property `name`, read into the member that `Member` points to, with its type from there.
template <auto Member>
constexpr Property<typename MemberOf<decltype(Member)>::Of> property(std::string_view name) {
    using Details = MemberOf<decltype(Member)>::Of;
    return {.name = name,
            .signature = kSignature<typename MemberOf<decltype(Member)>::Is>,
            .read = [](sd_bus_message* message, Details& details) {
                return read_value(message, details.*Member);
            }};
}

constexpr std::array kUnitProperties{
    property<&UnitDetails::active_since>("ActiveEnterTimestamp"),
    property<&UnitDetails::starting>("InactiveExitTimestampMonotonic"),
    property<&UnitDetails::started>("ActiveEnterTimestampMonotonic"),
    property<&UnitDetails::defined_in>("FragmentPath"),
    property<&UnitDetails::generated_from>("SourcePath"),
    property<&UnitDetails::changed_by>("DropInPaths"),
    property<&UnitDetails::needs>("Requires"),
    property<&UnitDetails::needs>("BindsTo"),
    property<&UnitDetails::wants>("Wants"),
    property<&UnitDetails::after>("After"),
    property<&UnitDetails::wanted_by>("WantedBy"),
    property<&UnitDetails::wanted_by>("RequiredBy"),
    property<&UnitDetails::triggers>("Triggers"),
};

constexpr std::array kSocketProperties{
    property<&SocketDetails::listen>("Listen"),
    property<&SocketDetails::accept>("Accept"),
};

// firewalld gives its settings as a dictionary from a method, not as properties.
constexpr std::array kZoneSettings{
    property<&FirewallZone::target>("target"),   property<&FirewallZone::interfaces>("interfaces"),
    property<&FirewallZone::sources>("sources"), property<&FirewallZone::services>("services"),
    property<&FirewallZone::ports>("ports"),     property<&FirewallZone::masquerade>("masquerade"),
};

constexpr std::array kServiceSettings{
    property<&FirewallService::ports>("ports"),
};

// fwupd too: a dictionary per device, and one per version that a device could get.
constexpr std::array kFirmwareProperties{
    property<&Firmware::id>("DeviceId"),   property<&Firmware::name>("Name"),
    property<&Firmware::vendor>("Vendor"), property<&Firmware::version>("Version"),
    property<&Firmware::flags>("Flags"),
};

constexpr std::array kReleaseProperties{
    property<&Firmware::update>("Version"),
};

constexpr std::array kBootProperties{
    property<&BootTimes::firmware>("FirmwareTimestampMonotonic"),
    property<&BootTimes::loader>("LoaderTimestampMonotonic"),
    property<&BootTimes::initrd>("InitRDTimestampMonotonic"),
    property<&BootTimes::userspace>("UserspaceTimestampMonotonic"),
    property<&BootTimes::finish>("FinishTimestampMonotonic"),
};

constexpr std::array kServiceProperties{
    property<&ServiceLock::user>("User"),
    property<&ServiceLock::dynamic_user>("DynamicUser"),
    property<&ServiceLock::no_new_privileges>("NoNewPrivileges"),
    property<&ServiceLock::protect_system>("ProtectSystem"),
    property<&ServiceLock::protect_home>("ProtectHome"),
    property<&ServiceLock::private_tmp>("PrivateTmp"),
    property<&ServiceLock::private_devices>("PrivateDevices"),
    property<&ServiceLock::private_network>("PrivateNetwork"),
    property<&ServiceLock::private_users>("PrivateUsers"),
    property<&ServiceLock::protect_kernel_tunables>("ProtectKernelTunables"),
    property<&ServiceLock::protect_kernel_modules>("ProtectKernelModules"),
    property<&ServiceLock::protect_kernel_logs>("ProtectKernelLogs"),
    property<&ServiceLock::protect_control_groups>("ProtectControlGroups"),
    property<&ServiceLock::protect_clock>("ProtectClock"),
    property<&ServiceLock::protect_hostname>("ProtectHostname"),
    property<&ServiceLock::namespaces>("RestrictNamespaces"),
    property<&ServiceLock::restrict_realtime>("RestrictRealtime"),
    property<&ServiceLock::restrict_suid_sgid>("RestrictSUIDSGID"),
    property<&ServiceLock::lock_personality>("LockPersonality"),
    property<&ServiceLock::memory_deny_write_execute>("MemoryDenyWriteExecute"),
    property<&ServiceLock::rights>("CapabilityBoundingSet"),
    property<&ServiceLock::system_calls>("SystemCallFilter"),
    property<&ServiceLock::address_families>("RestrictAddressFamilies"),
    property<&ServiceLock::device_policy>("DevicePolicy"),
    property<&ServiceLock::devices>("DeviceAllow"),
};

constexpr std::array kTimerProperties{
    property<&TimerDetails::starts>("Unit"),
    property<&TimerDetails::calendar>("TimersCalendar"),
    property<&TimerDetails::monotonic>("TimersMonotonic"),
    property<&TimerDetails::next>("NextElapseUSecRealtime"),
    property<&TimerDetails::next_since_boot>("NextElapseUSecMonotonic"),
    property<&TimerDetails::last>("LastTriggerUSec"),
    property<&TimerDetails::persistent>("Persistent"),
};

constexpr std::array kSessionProperties{
    property<&Session::type>("Type"),
    property<&Session::kind>("Class"),
    property<&Session::state>("State"),
    property<&Session::remote>("Remote"),
    property<&Session::remote_host>("RemoteHost"),
    property<&Session::service>("Service"),
    property<&Session::scope>("Scope"),
    property<&Session::tty>("TTY"),
    property<&Session::since>("Timestamp"),
    property<&Session::leader>("Leader"),
};

/// Reads the value of the variant that `message` is at into `details`, if it has the type that
/// `property` needs; skips it if not.
template <typename Details>
int read_property(sd_bus_message* message, Details& details, const Property<Details>& property) {
    if (sd_bus_message_verify_type(message, 'v', property.signature) <= 0) {
        return sd_bus_message_skip(message, "v");
    }
    return in_order(
        [&] { return sd_bus_message_enter_container(message, 'v', property.signature); },
        [&] { return property.read(message, details); },
        [&] { return sd_bus_message_exit_container(message); });
}

/// Reads a dictionary of named values, a{sv}, and keeps those in `properties`.
template <typename Details, std::size_t N>
std::expected<Details, std::error_code>
read_dictionary(sd_bus_message* raw, const std::array<Property<Details>, N>& properties,
                Details details = {}) {
    int r = sd_bus_message_enter_container(raw, 'a', "{sv}");
    if (r < 0) {
        return std::unexpected{bus_error(r)};
    }
    while ((r = sd_bus_message_enter_container(raw, 'e', "sv")) > 0) {
        std::string key;
        if (r = read_value(raw, key); r < 0) {
            return std::unexpected{bus_error(r)};
        }
        const auto* found = std::ranges::find(properties, key, &Property<Details>::name);
        r = found == properties.end() ? sd_bus_message_skip(raw, "v")
                                      : read_property(raw, details, *found);
        if (r >= 0) {
            r = sd_bus_message_exit_container(raw);
        }
        if (r < 0) {
            return std::unexpected{bus_error(r)};
        }
    }
    if (r < 0) {
        return std::unexpected{bus_error(r)};
    }
    return details;
}

/// Reads a list of dictionaries, aa{sv}.
template <typename Details, std::size_t N>
std::expected<std::vector<Details>, std::error_code>
read_dictionaries(sd_bus_message* raw, const std::array<Property<Details>, N>& properties) {
    if (const int r = sd_bus_message_enter_container(raw, 'a', "a{sv}"); r < 0) {
        return std::unexpected{bus_error(r)};
    }
    std::vector<Details> result;
    while (sd_bus_message_at_end(raw, 0) == 0) {
        auto details = read_dictionary(raw, properties);
        if (!details) {
            return std::unexpected{details.error()};
        }
        if (const int r = sd_bus_message_exit_container(raw); r < 0) {
            return std::unexpected{bus_error(r)};
        }
        result.push_back(std::move(*details));
    }
    return result;
}

/// Asks for all properties of one interface of an object, and keeps those in `properties`.
template <typename Details, std::size_t N>
std::expected<Details, std::error_code>
get_all(sd_bus* bus, std::string_view object, const char* interface,
        const std::array<Property<Details>, N>& properties, Details details = {},
        const char* service = kSystemd) {
    const std::string path{object};
    BusError error;
    sd_bus_message* raw = nullptr;
    const int r = sd_bus_call_method(bus, service, path.c_str(), kProperties, "GetAll",
                                     &error.error, &raw, "s", interface);
    const Message reply{raw};
    if (r < 0) {
        return std::unexpected{bus_error(r)};
    }
    return read_dictionary(raw, properties, std::move(details));
}

/// Calls a method of a service only if it runs. The bus would otherwise start it, and asking about
/// a firewall must not start one that was stopped.
std::expected<Message, std::error_code> call_running(sd_bus* bus, const char* service,
                                                     const char* path, const char* interface,
                                                     const char* member,
                                                     const char* argument = nullptr) {
    sd_bus_message* raw = nullptr;
    int r = sd_bus_message_new_method_call(bus, &raw, service, path, interface, member);
    const Message call{raw};
    if (r >= 0) {
        r = sd_bus_message_set_auto_start(raw, 0);
    }
    if (r >= 0 && argument != nullptr) {
        r = sd_bus_message_append_basic(raw, 's', argument);
    }
    BusError error;
    sd_bus_message* answer = nullptr;
    if (r >= 0) {
        r = sd_bus_call(bus, raw, 0, &error.error, &answer);
    }
    Message reply{answer};
    if (r < 0) {
        return std::unexpected{bus_error(r)};
    }
    return reply;
}

std::string joined(const std::vector<std::string>& parts) {
    std::string result;
    for (const auto& part : parts) {
        result += result.empty() ? "" : ", ";
        result += part;
    }
    return result;
}

} // namespace

void firmware_facts(const std::vector<Firmware>& devices, FactList& facts) {
    for (const Firmware& device : devices) {
        if (device.update.empty()) {
            continue;
        }
        facts.text(device.name, "vendor", device.vendor);
        facts.text(device.name, "version", device.version);
        facts.text(device.name, "update", device.update);
    }
}

bool is_shown(const UnitRow& row) noexcept {
    if (row.active == "failed") {
        return true;
    }
    return row.load == "loaded" && row.active != "inactive" &&
           std::ranges::any_of(kShownKinds, [&](auto kind) { return row.name.ends_with(kind); });
}

void unit_facts(const UnitRow& row, const UnitDetails& details, FactList& facts) {
    const auto& name = row.name;
    facts.text(name, "description", row.description);
    facts.text(name, "state", row.active);
    facts.text(name, "sub state", row.sub);
    facts.text(name, "job", row.job);
    if (row.load != "loaded") {
        facts.text(name, "load", row.load);
    }
    if (details.active_since > 0 && row.active != "failed") {
        facts.number(name, "since", static_cast<double>(details.active_since) / 1e6,
                     proto::FactUnit::UnixTime);
    }
    if (details.starting > 0 && details.started >= details.starting) {
        facts.number(name, "took to start",
                     static_cast<double>(details.started - details.starting) / 1e6,
                     proto::FactUnit::Seconds);
    }
    facts.text(name, "defined in", details.defined_in);
    facts.text(name, "generated from", details.generated_from);
    facts.text(name, "changed by", joined(details.changed_by));
    facts.text(name, "needs", joined(details.needs));
    facts.text(name, "wants", joined(details.wants));
    facts.text(name, "after", joined(details.after));
    facts.text(name, "wanted by", joined(details.wanted_by));
    if (details.lock) {
        lock_facts(name, *details.lock, facts);
    }
    if (details.timer) {
        timer_facts(name, *details.timer, facts);
    }
    if (details.socket) {
        std::string listens;
        for (const auto& [kind, address] : details.socket->listen) {
            listens += listens.empty() ? "" : "; ";
            listens.append(kind).append(1, ' ').append(address);
        }
        facts.text(name, "listens on", listens);
        facts.text(name, "starts", joined(details.triggers));
        if (details.socket->accept) {
            facts.text(name, "processes", "one for each connection");
        }
    }
}

void boot_facts(const BootTimes& boot, FactList& facts) {
    constexpr std::string_view kItem = "this boot";
    const auto phase = [&](std::string_view name, std::uint64_t from, std::uint64_t to) {
        if (to > from) {
            facts.number(kItem, name, static_cast<double>(to - from) / 1e6,
                         proto::FactUnit::Seconds);
        }
    };
    phase("firmware", boot.loader, boot.firmware);
    phase("loader", 0, boot.loader);
    // The kernel runs until the initrd, or without one until the system's own programs start.
    phase("kernel", 0, boot.initrd > 0 ? boot.initrd : boot.userspace);
    if (boot.initrd > 0) {
        phase("initrd", boot.initrd, boot.userspace);
    }
    if (boot.finish > 0) {
        phase("userspace", boot.userspace, boot.finish);
        phase("in all", 0, boot.firmware + boot.finish);
    } else {
        facts.text(kItem, "state", "still starting");
    }
}

void session_facts(const Session& session, FactList& facts) {
    const auto& item = session.id;
    facts.text(item, "user", session.user);
    facts.number(item, "user ID", session.uid);
    facts.text(item, "kind", session.type);
    facts.text(item, "class", session.kind);
    facts.text(item, "state", session.state);
    facts.text(item, "seat", session.seat);
    facts.text(item, "terminal", session.tty);
    facts.text(item, "logged in through", session.service);
    if (session.remote) {
        facts.text(item, "from",
                   session.remote_host.empty() ? "another computer" : session.remote_host);
    }
    facts.text(item, "scope", session.scope);
    if (session.since > 0) {
        facts.number(item, "since", static_cast<double>(session.since) / 1e6,
                     proto::FactUnit::UnixTime);
    }
    if (session.leader > 0) {
        facts.number(item, "first process", session.leader);
    }
}

void bus_name_facts(const BusName& name, FactList& facts) {
    facts.number(name.name, "process", name.pid);
}

void firewall_facts(const Firewall& firewall, FactList& facts) {
    for (const auto& zone : firewall.zones) {
        const auto& item = zone.name;
        if (zone.is_default) {
            facts.text(item, "default", "yes");
        }
        if (zone.is_hidden) {
            facts.text(item, "rules", "hidden");
            continue;
        }
        facts.text(item, "target", zone.target);
        facts.text(item, "interfaces", joined(zone.interfaces));
        facts.text(item, "sources", joined(zone.sources));
        facts.text(item, "services", joined(zone.services));
        std::vector<std::string> open;
        const auto add = [&](const std::vector<PortRule>& rules) {
            for (const auto& [port, protocol] : rules) {
                auto rule = port;
                rule.append(1, '/').append(protocol);
                if (std::ranges::find(open, rule) == open.end()) {
                    open.push_back(std::move(rule));
                }
            }
        };
        for (const auto& service : zone.services) {
            if (const auto found = firewall.services.find(service);
                found != firewall.services.end()) {
                add(found->second.ports);
            }
        }
        add(zone.ports);
        facts.text(item, "lets in", joined(open));
        if (zone.masquerade) {
            facts.text(item, "masquerade", "yes");
        }
    }
}

void timer_facts(std::string_view name, const TimerDetails& timer, FactList& facts) {
    facts.text(name, "starts", timer.starts);
    std::string when;
    for (const auto& rule : timer.calendar) {
        when += when.empty() ? "" : "; ";
        when += rule.spec;
    }
    for (const auto& rule : timer.monotonic) {
        when += when.empty() ? "" : "; ";
        // OnUnitActiveUSec, 3600000000 -> OnUnitActiveSec=3600s: as the unit file says it.
        auto base = std::string_view{rule.base};
        if (base.ends_with("USec")) {
            base.remove_suffix(4);
        }
        when += std::format("{}Sec={}s", base, rule.after / 1'000'000);
    }
    facts.text(name, "when", when);
    if (timer.next > 0) {
        facts.number(name, "next", static_cast<double>(timer.next) / 1e6,
                     proto::FactUnit::UnixTime);
    }
    if (timer.last > 0) {
        facts.number(name, "last", static_cast<double>(timer.last) / 1e6,
                     proto::FactUnit::UnixTime);
    }
    if (timer.persistent) {
        facts.text(name, "catches up", "a time missed while the computer was off");
    }
}

void lock_facts(std::string_view name, const ServiceLock& lock, FactList& facts) {
    const auto set = [](std::string_view value) { return !value.empty() && value != "no"; };
    constexpr std::uint64_t kAllRights = (std::uint64_t{1} << (CAP_LAST_CAP + 1)) - 1;
    const int kept = std::popcount(lock.rights & kAllRights);
    const bool limits_devices =
        lock.private_devices || (set(lock.device_policy) && lock.device_policy != "auto");
    // What `systemd-analyze security` weighs, without its weights: each counts the same here.
    const std::array<std::pair<std::string_view, bool>, 22> protections{{
        {"not root",
         lock.dynamic_user || (set(lock.user) && lock.user != "root" && lock.user != "0")},
        {"no new privileges", lock.no_new_privileges},
        {"fewer rights", kept < std::popcount(kAllRights)},
        {"system files read-only", set(lock.protect_system)},
        {"home folders hidden", set(lock.protect_home)},
        {"own /tmp", lock.private_tmp},
        {"only some devices", limits_devices},
        {"no network", lock.private_network},
        {"own users", lock.private_users},
        {"kernel settings read-only", lock.protect_kernel_tunables},
        {"no kernel modules", lock.protect_kernel_modules},
        {"no kernel log", lock.protect_kernel_logs},
        {"control groups read-only", lock.protect_control_groups},
        {"clock protected", lock.protect_clock},
        {"host name protected", lock.protect_hostname},
        {"no new namespaces", lock.namespaces != ~std::uint64_t{0}},
        {"no real-time", lock.restrict_realtime},
        {"no setuid files", lock.restrict_suid_sgid},
        {"personality locked", lock.lock_personality},
        {"no writable code", lock.memory_deny_write_execute},
        {"system calls filtered", !lock.system_calls.names.empty()},
        {"kinds of sockets limited", !lock.address_families.names.empty()},
    }};
    std::vector<std::string> on;
    std::vector<std::string> off;
    for (const auto& [protection, is_on] : protections) {
        (is_on ? on : off).emplace_back(protection);
    }
    facts.text(name, "runs as",
               lock.dynamic_user ? "a user made up for it"
               : set(lock.user)  ? std::string_view{lock.user}
                                 : "root");
    facts.text(name, "protected", joined(on));
    facts.text(name, "unprotected", joined(off));
    facts.text(name, "rights", std::format("{} of {}", kept, std::popcount(kAllRights)));
    std::vector<std::string> devices;
    if (lock.private_devices || lock.device_policy == "closed") {
        devices.emplace_back("the basic ones (null, zero, random, tty)");
    }
    for (const auto& [device, access] : lock.devices) {
        devices.push_back(std::format("{} ({})", device, access));
    }
    facts.text(name, "devices",
               !limits_devices   ? "all"
               : devices.empty() ? "none"
                                 : joined(devices));
}

std::expected<Bus, std::error_code> Bus::system() {
    sd_bus* bus = nullptr;
    if (const int r = sd_bus_open_system(&bus); r < 0) {
        return std::unexpected{bus_error(r)};
    }
    return Bus{bus};
}

std::expected<Bus, std::error_code> Bus::over(common::UniqueFd socket) {
    sd_bus* raw = nullptr;
    if (const int r = sd_bus_new(&raw); r < 0) {
        return std::unexpected{bus_error(r)};
    }
    Bus bus{raw};
    if (const int r = sd_bus_set_fd(raw, socket.get(), socket.get()); r < 0) {
        return std::unexpected{bus_error(r)};
    }
    (void)socket.release(); // the bus closes it from now on
    if (const int r = sd_bus_start(raw); r < 0) {
        return std::unexpected{bus_error(r)};
    }
    return bus;
}

Bus::Bus(Bus&& other) noexcept : bus_{std::exchange(other.bus_, nullptr)} {}

Bus& Bus::operator=(Bus&& other) noexcept {
    std::swap(bus_, other.bus_);
    return *this;
}

Bus::~Bus() {
    sd_bus_flush_close_unref(bus_);
}

std::expected<std::vector<UnitRow>, std::error_code> Bus::list_units() const {
    BusError error;
    sd_bus_message* raw = nullptr;
    int r = sd_bus_call_method(bus_, kSystemd, kManagerPath, kManager, "ListUnits", &error.error,
                               &raw, "");
    const Message reply{raw};
    if (r < 0) {
        return std::unexpected{bus_error(r)};
    }
    if (r = sd_bus_message_enter_container(raw, 'a', "(ssssssouso)"); r < 0) {
        return std::unexpected{bus_error(r)};
    }
    std::vector<UnitRow> rows;
    const char* name = nullptr;
    const char* description = nullptr;
    const char* load = nullptr;
    const char* active = nullptr;
    const char* sub = nullptr;
    const char* following = nullptr;
    const char* object = nullptr;
    std::uint32_t job_id = 0;
    const char* job = nullptr;
    const char* job_object = nullptr;
    while ((r = sd_bus_message_read(raw, "(ssssssouso)", &name, &description, &load, &active, &sub,
                                    &following, &object, &job_id, &job, &job_object)) > 0) {
        rows.push_back({.name = name,
                        .description = description,
                        .load = load,
                        .active = active,
                        .sub = sub,
                        .job = job_id == 0 ? "" : job,
                        .object = object});
    }
    if (r < 0) {
        return std::unexpected{bus_error(r)};
    }
    return rows;
}

std::expected<UnitDetails, std::error_code> Bus::unit_details(std::string_view object) const {
    return get_all(bus_, object, kUnit, kUnitProperties);
}

std::expected<ServiceLock, std::error_code> Bus::service_lock(std::string_view object) const {
    return get_all(bus_, object, kService, kServiceProperties);
}

std::expected<SocketDetails, std::error_code> Bus::socket_details(std::string_view object) const {
    return get_all(bus_, object, kSocket, kSocketProperties);
}

std::expected<BootTimes, std::error_code> Bus::boot_times() const {
    return get_all(bus_, kManagerPath, kManager, kBootProperties);
}

std::expected<std::vector<Session>, std::error_code> Bus::sessions() const {
    BusError error;
    sd_bus_message* raw = nullptr;
    int r = sd_bus_call_method(bus_, kLogind, kLogindPath, kLogindManager, "ListSessions",
                               &error.error, &raw, "");
    const Message reply{raw};
    if (r >= 0) {
        r = sd_bus_message_enter_container(raw, 'a', "(susso)");
    }
    if (r < 0) {
        return std::unexpected{bus_error(r)};
    }
    std::vector<Session> listed;
    while ((r = sd_bus_message_enter_container(raw, 'r', "susso")) > 0) {
        Session session;
        const char* object = nullptr;
        r = in_order(
            [&] { return read_value(raw, session.id); },
            [&] { return read_value(raw, session.uid); },
            [&] { return read_value(raw, session.user); },
            [&] { return read_value(raw, session.seat); },
            [&] { return sd_bus_message_read_basic(raw, 'o', static_cast<void*>(&object)); },
            [&] { return sd_bus_message_exit_container(raw); });
        if (r < 0) {
            return std::unexpected{bus_error(r)};
        }
        session.object = object;
        listed.push_back(std::move(session));
    }
    if (r < 0) {
        return std::unexpected{bus_error(r)};
    }
    std::vector<Session> result;
    for (auto& session : listed) {
        const auto object = session.object;
        // A session that ended in between is left out.
        if (auto read =
                get_all(bus_, object, kSession, kSessionProperties, std::move(session), kLogind)) {
            result.push_back(std::move(*read));
        }
    }
    return result;
}

std::expected<std::vector<BusName>, std::error_code> Bus::bus_names() const {
    BusError error;
    sd_bus_message* raw = nullptr;
    int r = sd_bus_call_method(bus_, kBroker, kBrokerPath, kBroker, "ListNames", &error.error, &raw,
                               "");
    const Message reply{raw};
    std::vector<std::string> names;
    if (r >= 0) {
        r = read_value(raw, names);
    }
    if (r < 0) {
        return std::unexpected{bus_error(r)};
    }
    std::vector<BusName> result;
    for (auto& name : names) {
        if (name.starts_with(':') || name == kBroker) {
            continue;
        }
        BusError asked;
        sd_bus_message* answer = nullptr;
        std::uint32_t pid = 0;
        r = sd_bus_call_method(bus_, kBroker, kBrokerPath, kBroker, "GetConnectionUnixProcessID",
                               &asked.error, &answer, "s", name.c_str());
        const Message owner{answer};
        // A name given up in between is left out.
        if (r >= 0 && sd_bus_message_read_basic(answer, 'u', &pid) > 0) {
            result.push_back({.name = std::move(name), .pid = pid});
        }
    }
    return result;
}

std::expected<Firewall, std::error_code> Bus::firewall() const {
    auto active = call_running(bus_, kFirewall, kFirewallPath, kFirewallZone, "getActiveZones");
    if (!active) {
        return std::unexpected{active.error()};
    }
    // Zone names, each with its interfaces and sources, which its settings have too.
    sd_bus_message* raw = active->get();
    std::vector<std::string> names;
    int r = sd_bus_message_enter_container(raw, 'a', "{sa{sas}}");
    while (r >= 0 && (r = sd_bus_message_enter_container(raw, 'e', "sa{sas}")) > 0) {
        std::string name;
        r = in_order([&] { return read_value(raw, name); },
                     [&] { return sd_bus_message_skip(raw, "a{sas}"); },
                     [&] { return sd_bus_message_exit_container(raw); });
        names.push_back(std::move(name));
    }
    if (r < 0) {
        return std::unexpected{bus_error(r)};
    }
    std::string fallback;
    if (auto reply = call_running(bus_, kFirewall, kFirewallPath, kFirewall, "getDefaultZone")) {
        if (read_value(reply->get(), fallback) < 0) {
            fallback.clear();
        }
    }
    if (!fallback.empty() && std::ranges::find(names, fallback) == names.end()) {
        names.push_back(fallback);
    }
    Firewall firewall;
    for (const auto& name : names) {
        auto reply = call_running(bus_, kFirewall, kFirewallPath, kFirewallZone, "getZoneSettings2",
                                  name.c_str());
        FirewallZone zone;
        zone.name = name;
        zone.is_default = name == fallback;
        if (!reply) {
            zone.is_hidden = true; // or removed in between, then the next round knows
            firewall.zones.push_back(std::move(zone));
            continue;
        }
        if (auto read = read_dictionary(reply->get(), kZoneSettings, std::move(zone))) {
            firewall.zones.push_back(std::move(*read));
        }
    }
    for (const auto& zone : firewall.zones) {
        for (const auto& service : zone.services) {
            if (firewall.services.contains(service)) {
                continue;
            }
            auto reply = call_running(bus_, kFirewall, kFirewallPath, kFirewall,
                                      "getServiceSettings2", service.c_str());
            if (!reply) {
                continue;
            }
            if (auto read = read_dictionary(reply->get(), kServiceSettings)) {
                firewall.services.emplace(service, std::move(*read));
            }
        }
    }
    return firewall;
}

std::expected<std::vector<Firmware>, std::error_code> Bus::firmware() const {
    auto reply = call_running(bus_, kFwupd, "/", kFwupd, "GetDevices");
    if (!reply) {
        return std::unexpected{reply.error()};
    }
    auto devices = read_dictionaries(reply->get(), kFirmwareProperties);
    if (!devices) {
        return std::unexpected{devices.error()};
    }
    constexpr std::uint64_t kUpdatable = 1U << 1U; // FWUPD_DEVICE_FLAG_UPDATABLE
    std::erase_if(*devices, [](const Firmware& device) {
        return (device.flags & kUpdatable) == 0 || device.id.empty();
    });
    for (Firmware& device : *devices) {
        // An error means that there is nothing newer.
        auto upgrades = call_running(bus_, kFwupd, "/", kFwupd, "GetUpgrades", device.id.c_str());
        if (!upgrades) {
            continue;
        }
        if (auto read = read_dictionaries(upgrades->get(), kReleaseProperties);
            read && !read->empty()) {
            device.update = std::move(read->front().update); // the newest comes first
        }
    }
    return devices;
}

std::expected<TimerDetails, std::error_code> Bus::timer_details(std::string_view object) const {
    auto timer = get_all(bus_, object, kTimer, kTimerProperties);
    if (timer && timer->next == 0 && timer->next_since_boot > 0) {
        // A time after boot becomes a moment: now, plus how long it is from now since boot.
        timespec since_boot{};
        timespec now{};
        ::clock_gettime(CLOCK_MONOTONIC, &since_boot);
        ::clock_gettime(CLOCK_REALTIME, &now);
        const auto micros = [](const timespec& time) {
            return static_cast<std::int64_t>(time.tv_sec) * 1'000'000 + time.tv_nsec / 1000;
        };
        const auto moment =
            micros(now) - micros(since_boot) + static_cast<std::int64_t>(timer->next_since_boot);
        timer->next = static_cast<std::uint64_t>(std::max<std::int64_t>(moment, 0));
    }
    return timer;
}

void Bus::drop_unasked() const {
    // Signals nobody waits for are dropped, method calls get an error: this bus exports nothing.
    while (sd_bus_process(bus_, nullptr) > 0) {
    }
}

void follow_system_bus(std::chrono::milliseconds interval,
                       const std::function<void(model::Batch)>& sink, const std::stop_token& stop) {
    struct Known {
        std::string state;
        UnitDetails details;
        std::chrono::steady_clock::time_point read;
    };
    std::map<std::string, Known, std::less<>> known;
    std::optional<Bus> bus;
    std::optional<BootTimes> boot;
    std::uint32_t asked_fwupd = 0; // the process that was asked last
    std::error_code failed;        // the last failure told, so it is told once
    const auto send = [&](std::string group, std::vector<proto::FactEntry> entries) {
        const auto now = std::chrono::steady_clock::now().time_since_epoch();
        model::Batch batch;
        batch.facts.push_back(
            {.name = std::move(group),
             .read_ns = static_cast<std::uint64_t>(
                 std::chrono::duration_cast<std::chrono::nanoseconds>(now).count()),
             .entries = std::move(entries)});
        sink(std::move(batch));
    };
    const auto fail = [&](std::error_code error) {
        if (error != failed) {
            common::log_error("systemd's units and logins are not shown: {}", error.message());
            failed = error;
        }
        bus.reset();
        if (!known.empty()) {
            known.clear();
            // What was told is no longer known to be true.
            send("units", {});
            send("sessions", {});
            send("bus names", {});
            send("firewall", {});
        }
    };
    repeat(interval, stop, [&] {
        if (!bus) {
            auto opened = Bus::system();
            if (!opened) {
                fail(opened.error());
                return;
            }
            bus = std::move(*opened);
        }
        const auto now = std::chrono::steady_clock::now();
        auto rows = bus->list_units();
        if (!rows) {
            fail(rows.error());
            return;
        }
        failed = {};
        FactList facts;
        std::map<std::string, Known, std::less<>> next;
        for (const UnitRow& row : *rows) {
            if (!is_shown(row)) {
                continue;
            }
            auto state = row.active + '/' + row.sub + '/' + row.job;
            auto old = known.find(row.name);
            const bool fresh = old != known.end() && old->second.state == state &&
                               now - old->second.read < kDetailsAge;
            Known unit = fresh ? std::move(old->second)
                               : Known{.state = std::move(state),
                                       .details = bus->unit_details(row.object).value_or({}),
                                       .read = now};
            if (!fresh && row.name.ends_with(".service")) {
                if (auto lock = bus->service_lock(row.object)) {
                    unit.details.lock = std::move(*lock);
                }
            }
            if (!fresh && row.name.ends_with(".socket")) {
                if (auto socket = bus->socket_details(row.object)) {
                    unit.details.socket = std::move(*socket);
                }
            }
            // Every round: when it elapses next changes without a change of state.
            if (row.name.ends_with(".timer")) {
                if (auto timer = bus->timer_details(row.object)) {
                    unit.details.timer = std::move(*timer);
                }
            }
            unit_facts(row, unit.details, facts);
            next.insert_or_assign(row.name, std::move(unit));
        }
        known = std::move(next);
        send("units", std::move(facts).take());
        // Once it has finished, this boot doesn't change any more.
        if (!boot || boot->finish == 0) {
            if (auto read = bus->boot_times()) {
                boot = *read;
            }
        }
        if (boot) {
            FactList phases;
            boot_facts(*boot, phases);
            send("boot", std::move(phases).take());
        }
        // Without logind (in some containers) there are no logins to tell, and units still are.
        if (auto sessions = bus->sessions()) {
            FactList logins;
            for (const auto& session : *sessions) {
                session_facts(session, logins);
            }
            send("sessions", std::move(logins).take());
        }
        if (auto names = bus->bus_names()) {
            FactList owners;
            for (const auto& name : *names) {
                bus_name_facts(name, owners);
                // Once per run of fwupd: it stops when nobody asks for a while, and what it said
                // stays true after that.
                // shortcut: an update found later in the same run isn't seen; follow its signal
                // "Changed" if that matters.
                if (name.name == kFwupd && name.pid != asked_fwupd) {
                    asked_fwupd = name.pid;
                    if (const auto devices = bus->firmware()) {
                        FactList updates;
                        firmware_facts(*devices, updates);
                        send("firmware updates", std::move(updates).take());
                    }
                }
            }
            send("bus names", std::move(owners).take());
        }
        // Without firewalld (stopped, or another firewall) nothing is known about the rules.
        FactList zones;
        if (auto firewall = bus->firewall()) {
            firewall_facts(*firewall, zones);
        }
        send("firewall", std::move(zones).take());
        bus->drop_unasked();
    });
}

} // namespace procpolis::sources
