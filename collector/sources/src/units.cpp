#include <procpolis/common/log.hpp>
#include <procpolis/sources/units.hpp>

#include "repeat.hpp"

#include <systemd/sd-bus.h>

#include <algorithm>
#include <array>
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
constexpr const char* kManagerPath = "/org/freedesktop/systemd1";
constexpr const char* kManager = "org.freedesktop.systemd1.Manager";
constexpr const char* kUnit = "org.freedesktop.systemd1.Unit";
constexpr const char* kProperties = "org.freedesktop.DBus.Properties";

/// Details older than this are read again, so a changed unit file shows without a change of state.
constexpr std::chrono::minutes kDetailsAge{5};

constexpr std::array kShownKinds{std::string_view{".service"}, std::string_view{".scope"}};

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

/// Where a property goes in UnitDetails, by its type on the bus.
using Field = std::variant<std::string UnitDetails::*, std::vector<std::string> UnitDetails::*,
                           std::uint64_t UnitDetails::*>;

constexpr std::array<std::pair<std::string_view, Field>, 12> kFields{{
    {"ActiveEnterTimestamp", &UnitDetails::active_since},
    {"InactiveExitTimestampMonotonic", &UnitDetails::starting},
    {"ActiveEnterTimestampMonotonic", &UnitDetails::started},
    {"FragmentPath", &UnitDetails::defined_in},
    {"SourcePath", &UnitDetails::generated_from},
    {"DropInPaths", &UnitDetails::changed_by},
    {"Requires", &UnitDetails::needs},
    {"BindsTo", &UnitDetails::needs},
    {"Wants", &UnitDetails::wants},
    {"After", &UnitDetails::after},
    {"WantedBy", &UnitDetails::wanted_by},
    {"RequiredBy", &UnitDetails::wanted_by},
}};

/// Reads one string. Returns what sd-bus returns: 0 at the end of an array.
int read_string(sd_bus_message* message, std::string& into) {
    const char* text = nullptr;
    const int r = sd_bus_message_read_basic(message, 's', static_cast<void*>(&text));
    if (r > 0) {
        into = text;
    }
    return r;
}

/// Reads an array of strings, appending them.
int read_strings(sd_bus_message* message, std::vector<std::string>& into) {
    int r = sd_bus_message_enter_container(message, 'a', "s");
    if (r < 0) {
        return r;
    }
    std::string text;
    while ((r = read_string(message, text)) > 0) {
        into.push_back(std::move(text));
    }
    return r < 0 ? r : sd_bus_message_exit_container(message);
}

/// Reads the value of a variant into `field` if it has the type that the field needs; else skips
/// it.
int read_field(sd_bus_message* message, UnitDetails& details, const Field& field) {
    const char* signature = std::visit(
        [](auto member) -> const char* {
            using Member = decltype(member);
            if constexpr (std::is_same_v<Member, std::string UnitDetails::*>) {
                return "s";
            } else if constexpr (std::is_same_v<Member, std::uint64_t UnitDetails::*>) {
                return "t";
            } else {
                return "as";
            }
        },
        field);
    if (sd_bus_message_verify_type(message, 'v', signature) <= 0) {
        return sd_bus_message_skip(message, "v");
    }
    int r = sd_bus_message_enter_container(message, 'v', signature);
    if (r < 0) {
        return r;
    }
    std::visit(
        [&](auto member) {
            using Member = decltype(member);
            if constexpr (std::is_same_v<Member, std::string UnitDetails::*>) {
                r = read_string(message, details.*member);
            } else if constexpr (std::is_same_v<Member, std::uint64_t UnitDetails::*>) {
                r = sd_bus_message_read_basic(message, 't', &(details.*member));
            } else {
                r = read_strings(message, details.*member);
            }
        },
        field);
    return r < 0 ? r : sd_bus_message_exit_container(message);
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
    const std::string path{object};
    BusError error;
    sd_bus_message* raw = nullptr;
    int r = sd_bus_call_method(bus_, kSystemd, path.c_str(), kProperties, "GetAll", &error.error,
                               &raw, "s", kUnit);
    const Message reply{raw};
    if (r < 0) {
        return std::unexpected{bus_error(r)};
    }
    if (r = sd_bus_message_enter_container(raw, 'a', "{sv}"); r < 0) {
        return std::unexpected{bus_error(r)};
    }
    UnitDetails details;
    while ((r = sd_bus_message_enter_container(raw, 'e', "sv")) > 0) {
        std::string key;
        if (r = read_string(raw, key); r < 0) {
            return std::unexpected{bus_error(r)};
        }
        const auto* field =
            std::ranges::find(kFields, key, &std::pair<std::string_view, Field>::first);
        r = field == kFields.end() ? sd_bus_message_skip(raw, "v")
                                   : read_field(raw, details, field->second);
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

void Bus::drop_unasked() const {
    // Signals nobody waits for are dropped, method calls get an error: this bus exports nothing.
    while (sd_bus_process(bus_, nullptr) > 0) {
    }
}

void follow_units(std::chrono::milliseconds interval, const std::function<void(model::Batch)>& sink,
                  const std::stop_token& stop) {
    struct Known {
        std::string state;
        UnitDetails details;
        std::chrono::steady_clock::time_point read;
    };
    std::map<std::string, Known, std::less<>> known;
    std::optional<Bus> bus;
    std::error_code failed; // the last failure told, so it is told once
    const auto send = [&](std::vector<proto::FactEntry> entries) {
        const auto now = std::chrono::steady_clock::now().time_since_epoch();
        model::Batch batch;
        batch.facts.push_back(
            {.name = "units",
             .read_ns = static_cast<std::uint64_t>(
                 std::chrono::duration_cast<std::chrono::nanoseconds>(now).count()),
             .entries = std::move(entries)});
        sink(std::move(batch));
    };
    const auto fail = [&](std::error_code error) {
        if (error != failed) {
            common::log_error("systemd's units are not shown: {}", error.message());
            failed = error;
        }
        bus.reset();
        if (!known.empty()) {
            known.clear();
            send({}); // what was told is no longer known to be true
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
            Known unit = old != known.end() && old->second.state == state &&
                                 now - old->second.read < kDetailsAge
                             ? std::move(old->second)
                             : Known{.state = std::move(state),
                                     .details = bus->unit_details(row.object).value_or({}),
                                     .read = now};
            unit_facts(row, unit.details, facts);
            next.insert_or_assign(row.name, std::move(unit));
        }
        known = std::move(next);
        bus->drop_unasked();
        send(std::move(facts).take());
    });
}

} // namespace procpolis::sources
