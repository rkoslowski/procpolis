#include <procpolis/sources/units.hpp>

#include <catch2/catch_test_macros.hpp>
#include <sys/socket.h>
#include <systemd/sd-bus.h>

#include <algorithm>
#include <cstdint>
#include <string>
#include <thread>

using procpolis::common::UniqueFd;
using procpolis::sources::Bus;
using procpolis::sources::FactList;
using procpolis::sources::is_shown;
using procpolis::sources::unit_facts;
using procpolis::sources::UnitDetails;
using procpolis::sources::UnitRow;

namespace {

UnitRow row(std::string name, std::string active, std::string sub = "running",
            std::string load = "loaded") {
    return {.name = std::move(name),
            .description = "",
            .load = std::move(load),
            .active = std::move(active),
            .sub = std::move(sub),
            .job = "",
            .object = "/"};
}

std::string text_of(const std::vector<procpolis::proto::FactEntry>& entries, std::string_view key) {
    const auto found =
        std::ranges::find_if(entries, [&](const auto& entry) { return entry.key == key; });
    if (found == entries.end()) {
        return "(none)";
    }
    return found->text.empty() ? "(number)" : found->text;
}

// A systemd of our own, on the other end of a socketpair: two units, one of which sends its
// properties with types that systemd never uses.

constexpr const char* kGood = "/org/freedesktop/systemd1/unit/web_2eservice";
constexpr const char* kOdd = "/org/freedesktop/systemd1/unit/odd_2eservice";
constexpr const char* kTimer = "/org/freedesktop/systemd1/unit/trim_2etimer";

int list_units(sd_bus_message* call, void* /*userdata*/, sd_bus_error* /*error*/) {
    return sd_bus_reply_method_return(call, "a(ssssssouso)", 2, "web.service", "The web server",
                                      "loaded", "active", "running", "", kGood, 0U, "", "/",
                                      "odd.service", "Odd", "loaded", "activating", "start", "",
                                      kOdd, 7U, "start", "/org/freedesktop/systemd1/job/7");
}

int text(sd_bus* /*bus*/, const char* /*path*/, const char* /*interface*/, const char* property,
         sd_bus_message* reply, void* /*userdata*/, sd_bus_error* /*error*/) {
    const std::string_view name{property};
    return sd_bus_message_append(
        reply, "s", name == "FragmentPath" ? "/usr/lib/systemd/system/web.service" : "");
}

int names(sd_bus* /*bus*/, const char* /*path*/, const char* /*interface*/, const char* property,
          sd_bus_message* reply, void* /*userdata*/, sd_bus_error* /*error*/) {
    const std::string_view name{property};
    if (name == "Requires") {
        return sd_bus_message_append(reply, "as", 2, "network.target", "sysinit.target");
    }
    if (name == "BindsTo") {
        return sd_bus_message_append(reply, "as", 1, "db.service");
    }
    if (name == "DropInPaths") {
        return sd_bus_message_append(reply, "as", 1, "/etc/systemd/system/web.service.d/a.conf");
    }
    return sd_bus_message_append(reply, "as", 0);
}

int moment(sd_bus* /*bus*/, const char* /*path*/, const char* /*interface*/, const char* property,
           sd_bus_message* reply, void* /*userdata*/, sd_bus_error* /*error*/) {
    const std::string_view name{property};
    const std::uint64_t value = name == "ActiveEnterTimestamp"             ? 1'700'000'000'000'000
                                : name == "InactiveExitTimestampMonotonic" ? 2'000'000
                                                                           : 3'500'000;
    return sd_bus_message_append(reply, "t", value);
}

int number(sd_bus* /*bus*/, const char* /*path*/, const char* /*interface*/,
           const char* /*property*/, sd_bus_message* reply, void* /*userdata*/,
           sd_bus_error* /*error*/) {
    return sd_bus_message_append(reply, "u", 42U);
}

int lock_value(sd_bus* /*bus*/, const char* /*path*/, const char* /*interface*/,
               const char* property, sd_bus_message* reply, void* /*userdata*/,
               sd_bus_error* /*error*/) {
    const std::string_view name{property};
    if (name == "User" || name == "ProtectSystem" || name == "DevicePolicy") {
        return sd_bus_message_append(reply, "s",
                                     name == "User"            ? "web"
                                     : name == "ProtectSystem" ? "strict"
                                                               : "closed");
    }
    if (name == "NoNewPrivileges") {
        return sd_bus_message_append(reply, "b", 1);
    }
    if (name == "CapabilityBoundingSet") {
        return sd_bus_message_append(reply, "t", std::uint64_t{0b101} << 10);
    }
    if (name == "SystemCallFilter") {
        return sd_bus_message_append(reply, "(bas)", 1, 1, "@system-service");
    }
    return sd_bus_message_append(reply, "a(ss)", 1, "/dev/dri", "rw");
}

int timer_value(sd_bus* /*bus*/, const char* /*path*/, const char* /*interface*/,
                const char* property, sd_bus_message* reply, void* /*userdata*/,
                sd_bus_error* /*error*/) {
    const std::string_view name{property};
    if (name == "Unit") {
        return sd_bus_message_append(reply, "s", "trim.service");
    }
    if (name == "TimersCalendar") {
        return sd_bus_message_append(reply, "a(sst)", 1, "OnCalendar", "Mon *-*-* 00:00:00",
                                     std::uint64_t{1'800'000'000'000'000});
    }
    if (name == "TimersMonotonic") {
        return sd_bus_message_append(reply, "a(stt)", 1, "OnBootUSec", std::uint64_t{900'000'000},
                                     std::uint64_t{0});
    }
    if (name == "Persistent") {
        return sd_bus_message_append(reply, "b", 1);
    }
    return sd_bus_message_append(reply, "t",
                                 name == "NextElapseUSecRealtime" ? 1'800'000'000'000'000 : 0);
}

constexpr const char* kSession = "/org/freedesktop/login1/session/_32";

int list_sessions(sd_bus_message* call, void* /*userdata*/, sd_bus_error* /*error*/) {
    // The second one ended before its properties were asked for: it has no object any more.
    return sd_bus_reply_method_return(call, "a(susso)", 2, "2", 1000U, "anna", "seat0", kSession,
                                      "7", 1001U, "ben", "", "/org/freedesktop/login1/session/_37");
}

int list_names(sd_bus_message* call, void* /*userdata*/, sd_bus_error* /*error*/) {
    // The broker's own name, a unique name, two services, and one that is given up before it is
    // asked who owns it.
    return sd_bus_reply_method_return(call, "as", 5, "org.freedesktop.DBus", ":1.7",
                                      "org.example.Web", "org.example.Gone", "org.example.Disk");
}

int name_owner(sd_bus_message* call, void* /*userdata*/, sd_bus_error* error) {
    const char* name = nullptr;
    const int r = sd_bus_message_read(call, "s", &name);
    if (r < 0) {
        return r;
    }
    const std::string_view asked{name};
    if (asked == "org.example.Gone") {
        return sd_bus_error_set(error, "org.freedesktop.DBus.Error.NameHasNoOwner", "gone");
    }
    return sd_bus_reply_method_return(call, "u", asked == "org.example.Web" ? 31U : 42U);
}

int active_zones(sd_bus_message* call, void* /*userdata*/, sd_bus_error* /*error*/) {
    return sd_bus_reply_method_return(call, "a{sa{sas}}", 1, "home", 2, "interfaces", 1, "eth0",
                                      "sources", 0);
}

int default_zone(sd_bus_message* call, void* /*userdata*/, sd_bus_error* /*error*/) {
    return sd_bus_reply_method_return(call, "s", "public");
}

int zone_settings(sd_bus_message* call, void* /*userdata*/, sd_bus_error* /*error*/) {
    const char* zone = nullptr;
    if (const int r = sd_bus_message_read(call, "s", &zone); r < 0) {
        return r;
    }
    if (std::string_view{zone} == "home") {
        // "ports" with the wrong type is skipped; the rest is still read.
        return sd_bus_reply_method_return(call, "a{sv}", 5, "target", "s", "default", "services",
                                          "as", 2, "ssh", "unknown", "ports", "a(ss)", 2,
                                          "1025-65535", "tcp", "22", "tcp", "interfaces", "as", 1,
                                          "eth0", "masquerade", "b", 1);
    }
    return sd_bus_reply_method_return(call, "a{sv}", 2, "target", "s", "DROP", "ports", "s",
                                      "not a list");
}

int service_settings(sd_bus_message* call, void* /*userdata*/, sd_bus_error* error) {
    const char* service = nullptr;
    if (const int r = sd_bus_message_read(call, "s", &service); r < 0) {
        return r;
    }
    if (std::string_view{service} != "ssh") {
        return sd_bus_error_set(error, "org.fedoraproject.FirewallD1.Exception", "INVALID_SERVICE");
    }
    return sd_bus_reply_method_return(call, "a{sv}", 2, "short", "s", "SSH", "ports", "a(ss)", 1,
                                      "22", "tcp");
}

int session_value(sd_bus* /*bus*/, const char* /*path*/, const char* /*interface*/,
                  const char* property, sd_bus_message* reply, void* /*userdata*/,
                  sd_bus_error* /*error*/) {
    const std::string_view name{property};
    if (name == "Remote") {
        return sd_bus_message_append(reply, "b", 1);
    }
    if (name == "Timestamp") {
        return sd_bus_message_append(reply, "t", std::uint64_t{1'700'000'000'000'000});
    }
    if (name == "Leader") {
        return sd_bus_message_append(reply, "u", 4242U);
    }
    return sd_bus_message_append(reply, "s",
                                 name == "Type"         ? "tty"
                                 : name == "Class"      ? "user"
                                 : name == "RemoteHost" ? "192.0.2.7"
                                 : name == "Service"    ? "sshd"
                                                        : "");
}

int boot_value(sd_bus* /*bus*/, const char* /*path*/, const char* /*interface*/,
               const char* property, sd_bus_message* reply, void* /*userdata*/,
               sd_bus_error* /*error*/) {
    const std::string_view name{property};
    return sd_bus_message_append(reply, "t",
                                 name == "FirmwareTimestampMonotonic"    ? std::uint64_t{26'000'000}
                                 : name == "LoaderTimestampMonotonic"    ? std::uint64_t{6'000'000}
                                 : name == "UserspaceTimestampMonotonic" ? std::uint64_t{2'000'000}
                                 : name == "FinishTimestampMonotonic"    ? std::uint64_t{30'000'000}
                                                                         : std::uint64_t{0});
}

int socket_value(sd_bus* /*bus*/, const char* /*path*/, const char* /*interface*/,
                 const char* property, sd_bus_message* reply, void* /*userdata*/,
                 sd_bus_error* /*error*/) {
    if (std::string_view{property} == "Accept") {
        return sd_bus_message_append(reply, "b", 0);
    }
    return sd_bus_message_append(reply, "a(ss)", 2, "Stream", "/run/web.sock", "Stream", "[::]:80");
}

int firmware_devices(sd_bus_message* call, void* /*userdata*/, sd_bus_error* /*error*/) {
    return sd_bus_reply_method_return(
        call, "aa{sv}", 3, //
        5, "DeviceId", "s", "a1", "Name", "s", "Some SSD", "Version", "s", "1.0", "Flags", "t",
        std::uint64_t{2}, "Guid", "as", 1, "x",                                           //
        3, "DeviceId", "s", "b2", "Name", "s", "Current", "Flags", "t", std::uint64_t{3}, //
        3, "DeviceId", "s", "c3", "Name", "s", "Fixed", "Flags", "t", std::uint64_t{1});
}

int firmware_upgrades(sd_bus_message* call, void* /*userdata*/, sd_bus_error* error) {
    const char* id = nullptr;
    if (sd_bus_message_read(call, "s", &id) < 0 || std::string_view{id} != "a1") {
        return sd_bus_error_set(error, "org.freedesktop.fwupd.NothingToDo", "no upgrades");
    }
    return sd_bus_reply_method_return(call, "aa{sv}", 2, 1, "Version", "s", "3.0", 1, "Version",
                                      "s", "2.0");
}

// NOLINTBEGIN(cppcoreguidelines-avoid-c-arrays,modernize-avoid-c-arrays): sd-bus takes C arrays
const sd_bus_vtable kFwupdTable[] = {
    SD_BUS_VTABLE_START(0),
    SD_BUS_METHOD("GetDevices", "", "aa{sv}", firmware_devices, 0),
    SD_BUS_METHOD("GetUpgrades", "s", "aa{sv}", firmware_upgrades, 0),
    SD_BUS_VTABLE_END,
};

const sd_bus_vtable kManagerTable[] = {
    SD_BUS_VTABLE_START(0),
    SD_BUS_METHOD("ListUnits", "", "a(ssssssouso)", list_units, 0),
    SD_BUS_PROPERTY("FirmwareTimestampMonotonic", "t", boot_value, 0, 0),
    SD_BUS_PROPERTY("LoaderTimestampMonotonic", "t", boot_value, 0, 0),
    SD_BUS_PROPERTY("InitRDTimestampMonotonic", "t", boot_value, 0, 0),
    SD_BUS_PROPERTY("UserspaceTimestampMonotonic", "t", boot_value, 0, 0),
    SD_BUS_PROPERTY("FinishTimestampMonotonic", "t", boot_value, 0, 0),
    SD_BUS_VTABLE_END,
};

const sd_bus_vtable kGoodTable[] = {
    SD_BUS_VTABLE_START(0),
    SD_BUS_PROPERTY("Id", "s", text, 0, 0),
    SD_BUS_PROPERTY("FragmentPath", "s", text, 0, 0),
    SD_BUS_PROPERTY("DropInPaths", "as", names, 0, 0),
    SD_BUS_PROPERTY("Requires", "as", names, 0, 0),
    SD_BUS_PROPERTY("BindsTo", "as", names, 0, 0),
    SD_BUS_PROPERTY("ActiveEnterTimestamp", "t", moment, 0, 0),
    SD_BUS_PROPERTY("InactiveExitTimestampMonotonic", "t", moment, 0, 0),
    SD_BUS_PROPERTY("ActiveEnterTimestampMonotonic", "t", moment, 0, 0),
    SD_BUS_VTABLE_END,
};

const sd_bus_vtable kServiceTable[] = {
    SD_BUS_VTABLE_START(0),
    SD_BUS_PROPERTY("User", "s", lock_value, 0, 0),
    SD_BUS_PROPERTY("NoNewPrivileges", "b", lock_value, 0, 0),
    SD_BUS_PROPERTY("ProtectSystem", "s", lock_value, 0, 0),
    SD_BUS_PROPERTY("CapabilityBoundingSet", "t", lock_value, 0, 0),
    SD_BUS_PROPERTY("SystemCallFilter", "(bas)", lock_value, 0, 0),
    SD_BUS_PROPERTY("DevicePolicy", "s", lock_value, 0, 0),
    SD_BUS_PROPERTY("DeviceAllow", "a(ss)", lock_value, 0, 0),
    SD_BUS_VTABLE_END,
};

const sd_bus_vtable kTimerTable[] = {
    SD_BUS_VTABLE_START(0),
    SD_BUS_PROPERTY("Unit", "s", timer_value, 0, 0),
    SD_BUS_PROPERTY("TimersCalendar", "a(sst)", timer_value, 0, 0),
    SD_BUS_PROPERTY("TimersMonotonic", "a(stt)", timer_value, 0, 0),
    SD_BUS_PROPERTY("NextElapseUSecRealtime", "t", timer_value, 0, 0),
    SD_BUS_PROPERTY("LastTriggerUSec", "t", timer_value, 0, 0),
    SD_BUS_PROPERTY("Persistent", "b", timer_value, 0, 0),
    SD_BUS_VTABLE_END,
};

const sd_bus_vtable kLogindTable[] = {
    SD_BUS_VTABLE_START(0),
    SD_BUS_METHOD("ListSessions", "", "a(susso)", list_sessions, 0),
    SD_BUS_VTABLE_END,
};

const sd_bus_vtable kSessionTable[] = {
    SD_BUS_VTABLE_START(0),
    SD_BUS_PROPERTY("Type", "s", session_value, 0, 0),
    SD_BUS_PROPERTY("Class", "s", session_value, 0, 0),
    SD_BUS_PROPERTY("Remote", "b", session_value, 0, 0),
    SD_BUS_PROPERTY("RemoteHost", "s", session_value, 0, 0),
    SD_BUS_PROPERTY("Service", "s", session_value, 0, 0),
    SD_BUS_PROPERTY("Timestamp", "t", session_value, 0, 0),
    SD_BUS_PROPERTY("Leader", "u", session_value, 0, 0),
    SD_BUS_VTABLE_END,
};

const sd_bus_vtable kSocketTable[] = {
    SD_BUS_VTABLE_START(0),
    SD_BUS_PROPERTY("Listen", "a(ss)", socket_value, 0, 0),
    SD_BUS_PROPERTY("Accept", "b", socket_value, 0, 0),
    SD_BUS_VTABLE_END,
};

const sd_bus_vtable kBrokerTable[] = {
    SD_BUS_VTABLE_START(0),
    SD_BUS_METHOD("ListNames", "", "as", list_names, 0),
    SD_BUS_METHOD("GetConnectionUnixProcessID", "s", "u", name_owner, 0),
    SD_BUS_VTABLE_END,
};

const sd_bus_vtable kFirewallTable[] = {
    SD_BUS_VTABLE_START(0),
    SD_BUS_METHOD("getDefaultZone", "", "s", default_zone, 0),
    SD_BUS_METHOD("getServiceSettings2", "s", "a{sv}", service_settings, 0),
    SD_BUS_VTABLE_END,
};

const sd_bus_vtable kZoneTable[] = {
    SD_BUS_VTABLE_START(0),
    SD_BUS_METHOD("getActiveZones", "", "a{sa{sas}}", active_zones, 0),
    SD_BUS_METHOD("getZoneSettings2", "s", "a{sv}", zone_settings, 0),
    SD_BUS_VTABLE_END,
};

const sd_bus_vtable kOddTable[] = {
    SD_BUS_VTABLE_START(0),
    SD_BUS_PROPERTY("FragmentPath", "u", number, 0, 0),
    SD_BUS_PROPERTY("Requires", "u", number, 0, 0),
    SD_BUS_PROPERTY("ActiveEnterTimestamp", "s", text, 0, 0),
    SD_BUS_PROPERTY("After", "as", names, 0, 0),
    SD_BUS_VTABLE_END,
};
// NOLINTEND(cppcoreguidelines-avoid-c-arrays,modernize-avoid-c-arrays)

/// Serves the fake systemd until it is stopped.
class FakeSystemd {
public:
    FakeSystemd() {
        int ends[2] = {-1, -1}; // NOLINT(cppcoreguidelines-avoid-c-arrays,modernize-avoid-c-arrays)
        REQUIRE(::socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, ends) == 0);
        client_ = UniqueFd{ends[0]};
        server_ = std::jthread{[fd = UniqueFd{ends[1]}](const std::stop_token& stop) mutable {
            serve(std::move(fd), stop);
        }};
    }

    [[nodiscard]] UniqueFd client() { return std::move(client_); }

private:
    static void serve(UniqueFd fd, const std::stop_token& stop) {
        sd_bus* bus = nullptr;
        sd_id128_t id{};
        if (sd_bus_new(&bus) < 0 || sd_bus_set_fd(bus, fd.get(), fd.get()) < 0) {
            return;
        }
        (void)fd.release();
        (void)sd_id128_randomize(&id);
        (void)sd_bus_set_server(bus, 1, id);
        (void)sd_bus_add_object_vtable(bus, nullptr, "/org/freedesktop/systemd1",
                                       "org.freedesktop.systemd1.Manager", kManagerTable, nullptr);
        (void)sd_bus_add_object_vtable(bus, nullptr, kGood, "org.freedesktop.systemd1.Unit",
                                       kGoodTable, nullptr);
        (void)sd_bus_add_object_vtable(bus, nullptr, kGood, "org.freedesktop.systemd1.Service",
                                       kServiceTable, nullptr);
        (void)sd_bus_add_object_vtable(bus, nullptr, kOdd, "org.freedesktop.systemd1.Unit",
                                       kOddTable, nullptr);
        (void)sd_bus_add_object_vtable(bus, nullptr, kTimer, "org.freedesktop.systemd1.Timer",
                                       kTimerTable, nullptr);
        (void)sd_bus_add_object_vtable(bus, nullptr, kGood, "org.freedesktop.systemd1.Socket",
                                       kSocketTable, nullptr);
        (void)sd_bus_add_object_vtable(bus, nullptr, "/org/freedesktop/login1",
                                       "org.freedesktop.login1.Manager", kLogindTable, nullptr);
        (void)sd_bus_add_object_vtable(bus, nullptr, kSession, "org.freedesktop.login1.Session",
                                       kSessionTable, nullptr);
        (void)sd_bus_add_object_vtable(bus, nullptr, "/org/freedesktop/DBus",
                                       "org.freedesktop.DBus", kBrokerTable, nullptr);
        (void)sd_bus_add_object_vtable(bus, nullptr, "/org/fedoraproject/FirewallD1",
                                       "org.fedoraproject.FirewallD1", kFirewallTable, nullptr);
        (void)sd_bus_add_object_vtable(bus, nullptr, "/org/fedoraproject/FirewallD1",
                                       "org.fedoraproject.FirewallD1.zone", kZoneTable, nullptr);
        (void)sd_bus_add_object_vtable(bus, nullptr, "/", "org.freedesktop.fwupd", kFwupdTable,
                                       nullptr);
        if (sd_bus_start(bus) >= 0) {
            while (!stop.stop_requested()) {
                const int r = sd_bus_process(bus, nullptr);
                if (r < 0) {
                    break;
                }
                if (r == 0) {
                    (void)sd_bus_wait(bus, 50'000);
                }
            }
        }
        sd_bus_flush_close_unref(bus);
    }

    UniqueFd client_;
    std::jthread server_;
};

} // namespace

TEST_CASE("Services and scopes that are there, and every unit that failed, are shown", "[units]") {
    CHECK(is_shown(row("web.service", "active")));
    CHECK(is_shown(row("session-2.scope", "active")));
    CHECK(is_shown(row("web.service", "activating", "start")));
    CHECK(is_shown(row("disk.mount", "failed", "failed")));
    CHECK_FALSE(is_shown(row("web.service", "inactive", "dead")));
    CHECK_FALSE(is_shown(row("gone.service", "active", "running", "not-found")));
    CHECK(is_shown(row("trim.timer", "active", "waiting")));
    CHECK_FALSE(is_shown(row("multi-user.target", "active", "active")));
    CHECK_FALSE(is_shown(row("dev-sda.device", "active", "plugged")));
}

TEST_CASE("A unit's facts say its state, its files and what it depends on", "[units]") {
    FactList facts;
    unit_facts(row("web.service", "active"),
               UnitDetails{.active_since = 1'700'000'000'000'000,
                           .starting = 2'000'000,
                           .started = 3'500'000,
                           .defined_in = "/usr/lib/systemd/system/web.service",
                           .generated_from = "",
                           .changed_by = {"/etc/a.conf", "/etc/b.conf"},
                           .needs = {"db.service"},
                           .wants = {},
                           .after = {"network.target", "db.service"},
                           .wanted_by = {},
                           .triggers = {},
                           .lock = {},
                           .timer = {},
                           .socket = {}},
               facts);
    const auto entries = std::move(facts).take();
    CHECK(text_of(entries, "state") == "active");
    CHECK(text_of(entries, "sub state") == "running");
    CHECK(text_of(entries, "job") == "(none)");
    CHECK(text_of(entries, "load") == "(none)");
    CHECK(text_of(entries, "changed by") == "/etc/a.conf, /etc/b.conf");
    CHECK(text_of(entries, "after") == "network.target, db.service");
    CHECK(text_of(entries, "wants") == "(none)");
    const auto took = std::ranges::find_if(
        entries, [](const auto& entry) { return entry.key == "took to start"; });
    REQUIRE(took != entries.end());
    CHECK(took->number == 1.5);
    CHECK(took->unit == procpolis::proto::FactUnit::Seconds);
}

TEST_CASE("A failed unit has no time since which it is active", "[units]") {
    FactList facts;
    UnitDetails details;
    details.active_since = 1'000'000;
    unit_facts(row("web.service", "failed", "failed"), details, facts);
    const auto entries = std::move(facts).take();
    CHECK(text_of(entries, "since") == "(none)");
}

TEST_CASE("Units and their details are read over the bus", "[units]") {
    FakeSystemd systemd;
    auto bus = Bus::over(systemd.client());
    REQUIRE(bus.has_value());

    const auto rows = bus->list_units();
    REQUIRE(rows.has_value());
    REQUIRE(rows->size() == 2);
    CHECK((*rows)[0].name == "web.service");
    CHECK((*rows)[0].description == "The web server");
    CHECK((*rows)[0].job.empty());
    CHECK((*rows)[0].object == kGood);
    CHECK((*rows)[1].active == "activating");
    CHECK((*rows)[1].job == "start");

    const auto good = bus->unit_details(kGood);
    REQUIRE(good.has_value());
    CHECK(good->defined_in == "/usr/lib/systemd/system/web.service");
    CHECK(good->needs ==
          std::vector<std::string>{"network.target", "sysinit.target", "db.service"});
    CHECK(good->changed_by == std::vector<std::string>{"/etc/systemd/system/web.service.d/a.conf"});
    CHECK(good->active_since == 1'700'000'000'000'000);
    CHECK(good->started - good->starting == 1'500'000);

    // Properties of a type that systemd never uses are left out; the others are still read.
    const auto odd = bus->unit_details(kOdd);
    REQUIRE(odd.has_value());
    CHECK(odd->defined_in.empty());
    CHECK(odd->needs.empty());
    CHECK(odd->active_since == 0);
    CHECK(odd->after.empty());

    CHECK_FALSE(bus->unit_details("/org/freedesktop/systemd1/unit/none").has_value());

    const auto lock = bus->service_lock(kGood);
    REQUIRE(lock.has_value());
    CHECK(lock->user == "web");
    CHECK(lock->no_new_privileges);
    CHECK(lock->protect_system == "strict");
    CHECK(lock->rights == std::uint64_t{0b101} << 10);
    CHECK(lock->system_calls.allowed);
    CHECK(lock->system_calls.names == std::vector<std::string>{"@system-service"});
    REQUIRE(lock->devices.size() == 1);
    CHECK(lock->devices[0].device == "/dev/dri");
    CHECK(lock->devices[0].access == "rw");
    CHECK_FALSE(lock->private_tmp); // not sent: as systemd's default

    const auto timer = bus->timer_details(kTimer);
    REQUIRE(timer.has_value());
    CHECK(timer->starts == "trim.service");
    REQUIRE(timer->calendar.size() == 1);
    CHECK(timer->calendar[0].spec == "Mon *-*-* 00:00:00");
    REQUIRE(timer->monotonic.size() == 1);
    CHECK(timer->monotonic[0].after == 900'000'000);
    CHECK(timer->next == 1'800'000'000'000'000);
    CHECK(timer->last == 0);
    CHECK(timer->persistent);

    const auto socket = bus->socket_details(kGood);
    REQUIRE(socket.has_value());
    REQUIRE(socket->listen.size() == 2);
    CHECK(socket->listen[1].kind == "Stream");
    CHECK(socket->listen[1].address == "[::]:80");
    CHECK_FALSE(socket->accept);

    const auto boot = bus->boot_times();
    REQUIRE(boot.has_value());
    CHECK(boot->firmware == 26'000'000);
    CHECK(boot->initrd == 0);
    CHECK(boot->finish == 30'000'000);

    const auto names = bus->bus_names();
    REQUIRE(names.has_value());
    REQUIRE(names->size() == 2); // not the broker, not a unique name, not one that went away
    CHECK((*names)[0].name == "org.example.Web");
    CHECK((*names)[0].pid == 31);
    CHECK((*names)[1].name == "org.example.Disk");
    CHECK((*names)[1].pid == 42);

    const auto firewall = bus->firewall();
    REQUIRE(firewall.has_value());
    REQUIRE(firewall->zones.size() == 2); // the active zone, and the default one
    const auto& home = firewall->zones[0];
    CHECK(home.name == "home");
    CHECK_FALSE(home.is_default);
    CHECK(home.target == "default");
    CHECK(home.interfaces == std::vector<std::string>{"eth0"});
    CHECK(home.services == std::vector<std::string>{"ssh", "unknown"});
    REQUIRE(home.ports.size() == 2);
    CHECK(home.ports[0].port == "1025-65535");
    CHECK(home.masquerade);
    const auto& fallback = firewall->zones[1];
    CHECK(fallback.name == "public");
    CHECK(fallback.is_default);
    CHECK(fallback.target == "DROP");
    CHECK(fallback.ports.empty());           // of the wrong type
    REQUIRE(firewall->services.size() == 1); // "unknown" isn't known to firewalld either
    CHECK(firewall->services.at("ssh").ports.front().port == "22");

    const auto firmware = bus->firmware();
    REQUIRE(firmware.has_value());
    REQUIRE(firmware->size() == 2); // not the one that can't be updated
    CHECK(firmware->front().update == "3.0");
    CHECK(firmware->back().update.empty());
    procpolis::sources::FactList updates;
    procpolis::sources::firmware_facts(*firmware, updates);
    const auto told = std::move(updates).take();
    REQUIRE(told.size() == 2); // the version it has, and the one that waits
    CHECK(told.front().item == "Some SSD");

    const auto sessions = bus->sessions();
    REQUIRE(sessions.has_value());
    REQUIRE(sessions->size() == 1);
    const auto& session = sessions->front();
    CHECK(session.id == "2");
    CHECK(session.uid == 1000);
    CHECK(session.user == "anna");
    CHECK(session.seat == "seat0");
    CHECK(session.type == "tty");
    CHECK(session.remote);
    CHECK(session.remote_host == "192.0.2.7");
    CHECK(session.service == "sshd");
    CHECK(session.since == 1'700'000'000'000'000);
    CHECK(session.leader == 4242);
    CHECK(lock->namespaces == ~std::uint64_t{0});
}

TEST_CASE("A service's lock says who it runs as and which protections are on", "[units]") {
    FactList facts;
    procpolis::sources::lock_facts("web.service", {}, facts);
    auto entries = std::move(facts).take();
    CHECK(text_of(entries, "runs as") == "root");
    CHECK(text_of(entries, "protected") == "(none)");
    CHECK(text_of(entries, "unprotected").starts_with("not root, no new privileges, fewer rights"));
    CHECK(text_of(entries, "devices") == "all");

    procpolis::sources::ServiceLock lock;
    lock.dynamic_user = true;
    lock.private_devices = true;
    lock.devices = {{.device = "/dev/dri", .access = "rw"}};
    lock.rights = 0b11;
    lock.namespaces = 0;
    lock.system_calls = {.allowed = true, .names = {"@system-service"}};
    FactList more;
    procpolis::sources::lock_facts("web.service", lock, more);
    entries = std::move(more).take();
    CHECK(text_of(entries, "runs as") == "a user made up for it");
    CHECK(text_of(entries, "protected") ==
          "not root, fewer rights, only some devices, no new namespaces, system calls filtered");
    CHECK(text_of(entries, "rights").starts_with("2 of "));
    CHECK(text_of(entries, "devices") == "the basic ones (null, zero, random, tty), /dev/dri (rw)");
}

TEST_CASE("A timer's facts say what it starts and when", "[units]") {
    FactList facts;
    procpolis::sources::timer_facts(
        "trim.timer",
        {.starts = "trim.service",
         .calendar = {{.base = "OnCalendar", .spec = "Mon *-*-* 00:00:00", .next = 0}},
         .monotonic = {{.base = "OnUnitActiveUSec", .after = 3'600'000'000, .next = 0}},
         .next = 1'800'000'000'000'000,
         .next_since_boot = 0,
         .last = 0,
         .persistent = false},
        facts);
    const auto entries = std::move(facts).take();
    CHECK(text_of(entries, "starts") == "trim.service");
    CHECK(text_of(entries, "when") == "Mon *-*-* 00:00:00; OnUnitActiveSec=3600s");
    CHECK(text_of(entries, "next") == "(number)");
    CHECK(text_of(entries, "last") == "(none)"); // never elapsed
    CHECK(text_of(entries, "catches up") == "(none)");
}

TEST_CASE("A session's facts say who logged in, how and from where", "[units]") {
    FactList facts;
    procpolis::sources::session_facts({.id = "2",
                                       .uid = 1000,
                                       .user = "anna",
                                       .seat = "",
                                       .object = "/",
                                       .type = "tty",
                                       .kind = "user",
                                       .state = "active",
                                       .remote = true,
                                       .remote_host = "",
                                       .service = "sshd",
                                       .scope = "session-2.scope",
                                       .tty = "pts/0",
                                       .since = 0,
                                       .leader = 0},
                                      facts);
    const auto entries = std::move(facts).take();
    CHECK(text_of(entries, "user") == "anna");
    CHECK(text_of(entries, "from") == "another computer");
    CHECK(text_of(entries, "seat") == "(none)");
    CHECK(text_of(entries, "since") == "(none)");
    CHECK(text_of(entries, "logged in through") == "sshd");
}

TEST_CASE("A boot's phases follow one another, firmware and loader before the kernel", "[units]") {
    FactList facts;
    procpolis::sources::boot_facts({.firmware = 26'000'000,
                                    .loader = 6'000'000,
                                    .initrd = 1'000'000,
                                    .userspace = 5'500'000,
                                    .finish = 32'500'000},
                                   facts);
    const auto entries = std::move(facts).take();
    const auto seconds = [&](std::string_view key) {
        const auto found =
            std::ranges::find_if(entries, [&](const auto& entry) { return entry.key == key; });
        return found == entries.end() ? -1.0 : found->number;
    };
    CHECK(seconds("firmware") == 20.0);
    CHECK(seconds("loader") == 6.0);
    CHECK(seconds("kernel") == 1.0);
    CHECK(seconds("initrd") == 4.5);
    CHECK(seconds("userspace") == 27.0);
    CHECK(seconds("in all") == 58.5);

    FactList starting;
    procpolis::sources::boot_facts(
        {.firmware = 0, .loader = 0, .initrd = 0, .userspace = 2'000'000, .finish = 0}, starting);
    const auto early = std::move(starting).take();
    CHECK(text_of(early, "state") == "still starting");
    CHECK(text_of(early, "firmware") == "(none)"); // no firmware time: a virtual machine, say
}

TEST_CASE("A socket unit says where it listens and what it starts", "[units]") {
    FactList facts;
    UnitDetails details;
    details.triggers = {"web.service"};
    details.socket =
        procpolis::sources::SocketDetails{.listen = {{.kind = "Stream", .address = "/run/web.sock"},
                                                     {.kind = "Stream", .address = "[::]:80"}},
                                          .accept = true};
    unit_facts(row("web.socket", "active", "listening"), details, facts);
    const auto entries = std::move(facts).take();
    CHECK(text_of(entries, "listens on") == "Stream /run/web.sock; Stream [::]:80");
    CHECK(text_of(entries, "starts") == "web.service");
    CHECK(text_of(entries, "processes") == "one for each connection");
}

TEST_CASE("A firewall zone says which ports it lets in, those of its services first", "[units]") {
    procpolis::sources::Firewall firewall;
    firewall.services.emplace(
        "ssh", procpolis::sources::FirewallService{.ports = {{.port = "22", .protocol = "tcp"}}});
    firewall.zones.push_back(
        {.name = "home",
         .target = "default",
         .interfaces = {"eth0", "wlan0"},
         .sources = {},
         .services = {"ssh", "gone"},
         .ports = {{.port = "22", .protocol = "tcp"}, {.port = "1025-65535", .protocol = "udp"}},
         .masquerade = false,
         .is_default = true});
    FactList facts;
    procpolis::sources::firewall_facts(firewall, facts);
    const auto entries = std::move(facts).take();
    CHECK(text_of(entries, "default") == "yes");
    CHECK(text_of(entries, "interfaces") == "eth0, wlan0");
    CHECK(text_of(entries, "services") == "ssh, gone");
    CHECK(text_of(entries, "lets in") == "22/tcp, 1025-65535/udp"); // 22/tcp only once
    CHECK(text_of(entries, "sources") == "(none)");
    CHECK(text_of(entries, "masquerade") == "(none)");
}

TEST_CASE("A firewall zone that firewalld doesn't describe says so", "[units]") {
    procpolis::sources::Firewall firewall;
    firewall.zones.push_back({.name = "public",
                              .target = {},
                              .interfaces = {},
                              .sources = {},
                              .services = {},
                              .ports = {},
                              .masquerade = false,
                              .is_default = true,
                              .is_hidden = true});
    FactList facts;
    procpolis::sources::firewall_facts(firewall, facts);
    const auto entries = std::move(facts).take();
    CHECK(text_of(entries, "default") == "yes");
    CHECK(text_of(entries, "rules") == "hidden");
    CHECK(text_of(entries, "lets in") == "(none)"); // not "nothing", which would look closed
}
