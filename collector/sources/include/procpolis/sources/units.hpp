#pragma once

#include <procpolis/common/unique_fd.hpp>
#include <procpolis/model/observation.hpp>
#include <procpolis/sources/fact_parsers.hpp>

#include <chrono>
#include <cstdint>
#include <expected>
#include <functional>
#include <map>
#include <optional>
#include <stop_token>
#include <string>
#include <string_view>
#include <system_error>
#include <vector>

// systemd's units, asked over the system bus (ADR 0030).

struct sd_bus; // from <systemd/sd-bus.h>, which only units.cpp needs

namespace procpolis::sources {

/// One line of systemd's list of units.
struct UnitRow {
    std::string name;
    std::string description;
    /// loaded, not-found, masked, error
    std::string load;
    /// active, inactive, failed, activating, deactivating, reloading
    std::string active;
    /// What the kind of unit says about it: running, exited, dead, listening, waiting, ...
    std::string sub;
    /// What systemd is about to do with it: start, stop, restart, ... or nothing.
    std::string job;
    /// Where its properties are on the bus.
    std::string object;
};

/// A list that either names what is allowed or what is forbidden, such as SystemCallFilter=.
struct NameList {
    bool allowed = false;
    std::vector<std::string> names;
};

/// One line of DeviceAllow=: a device, and r, w and m for what may be done with it.
struct DeviceRule {
    std::string device;
    std::string access;
};

/// How systemd locks in a service: the settings that `systemd-analyze security` looks at.
struct ServiceLock {
    std::string user;
    bool dynamic_user = false;
    bool no_new_privileges = false;
    /// no, yes, full, strict
    std::string protect_system;
    /// no, yes, read-only, tmpfs
    std::string protect_home;
    bool private_tmp = false;
    bool private_devices = false;
    bool private_network = false;
    bool private_users = false;
    bool protect_kernel_tunables = false;
    bool protect_kernel_modules = false;
    bool protect_kernel_logs = false;
    bool protect_control_groups = false;
    bool protect_clock = false;
    bool protect_hostname = false;
    /// The kinds of namespaces it may still make, as clone flags; all bits when not restricted.
    std::uint64_t namespaces = ~std::uint64_t{0};
    bool restrict_realtime = false;
    bool restrict_suid_sgid = false;
    bool lock_personality = false;
    bool memory_deny_write_execute = false;
    /// The capabilities it may ever have.
    std::uint64_t rights = ~std::uint64_t{0};
    NameList system_calls;
    NameList address_families;
    /// auto, closed, strict
    std::string device_policy;
    std::vector<DeviceRule> devices;
};

/// What a socket unit listens on: Stream, Datagram, SequentialPacket, FIFO, Netlink, Special, ...
/// and an address, such as "/run/cups/cups.sock" or "[::]:22".
struct Listen {
    std::string kind;
    std::string address;
};

/// Where systemd listens for a service that it starts on the first connection.
struct SocketDetails {
    std::vector<Listen> listen;
    /// Accept=yes: one process for each connection, not one for all.
    bool accept = false;
};

/// When the phases of this boot ended, microseconds since the kernel started. Firmware and loader
/// ran before it, so they count backwards from there.
struct BootTimes {
    std::uint64_t firmware = 0;
    std::uint64_t loader = 0;
    std::uint64_t initrd = 0;
    std::uint64_t userspace = 0;
    std::uint64_t finish = 0;
};

/// How long each phase of this boot took, as facts about the item "this boot".
void boot_facts(const BootTimes& boot, FactList& facts);

/// When a timer elapses: OnCalendar= and the others that name a moment of the calendar.
struct CalendarRule {
    std::string base;
    std::string spec;
    std::uint64_t next = 0;
};

/// When a timer elapses: a time after something, such as OnBootSec= or OnUnitActiveSec=.
struct MonotonicRule {
    std::string base;
    std::uint64_t after = 0;
    std::uint64_t next = 0;
};

/// What a timer starts, and when. Times in microseconds since the Unix epoch.
struct TimerDetails {
    std::string starts;
    std::vector<CalendarRule> calendar;
    std::vector<MonotonicRule> monotonic;
    std::uint64_t next = 0;
    /// The same, for timers that count from boot (microseconds since boot), before it is turned
    /// into a moment of the calendar.
    std::uint64_t next_since_boot = 0;
    std::uint64_t last = 0;
    /// Persistent=: a time missed while the computer was off is caught up after boot.
    bool persistent = false;
};

/// What is read once for each unit, and again when its state changes.
struct UnitDetails {
    /// When it last became active, microseconds since the Unix epoch.
    std::uint64_t active_since = 0;
    /// When it last began to start and was done starting, microseconds since boot.
    std::uint64_t starting = 0;
    std::uint64_t started = 0;
    /// Its unit file, the generator's input that file was made from, the files that change it.
    std::string defined_in;
    std::string generated_from;
    std::vector<std::string> changed_by;
    /// Requires= and BindsTo=, Wants=, After=, and the other way round WantedBy= and RequiredBy=.
    std::vector<std::string> needs;
    std::vector<std::string> wants;
    std::vector<std::string> after;
    std::vector<std::string> wanted_by;
    /// What it starts: the service of a socket or a timer.
    std::vector<std::string> triggers;
    /// Only for services.
    std::optional<ServiceLock> lock;
    /// Only for timers.
    std::optional<TimerDetails> timer;
    /// Only for sockets.
    std::optional<SocketDetails> socket;
};

/// A login, as logind keeps it: a desktop, a text console, an SSH connection, or a user's own
/// systemd.
struct Session {
    std::string id;
    std::uint32_t uid = 0;
    std::string user;
    std::string seat;
    std::string object;
    /// wayland, x11, tty, mir, web, unspecified
    std::string type;
    /// user, greeter, lock-screen, background, manager, ...
    std::string kind;
    /// online, active, closing
    std::string state;
    bool remote = false;
    std::string remote_host;
    /// The PAM service it logged in through: gdm-password, sshd, login, systemd-user, ...
    std::string service;
    std::string scope;
    std::string tty;
    /// When it began, microseconds since the Unix epoch.
    std::uint64_t since = 0;
    std::uint32_t leader = 0;
};

/// The facts about one session, with its ID as the item.
void session_facts(const Session& session, FactList& facts);

/// A well-known name on the system bus, such as org.freedesktop.NetworkManager, and the process
/// whose connection owns it.
struct BusName {
    std::string name;
    std::uint32_t pid = 0;
};

/// One fact per name: the process that owns it, with the name as the item.
void bus_name_facts(const BusName& name, FactList& facts);

/// A port or a range of them that a firewall zone lets in: "22" or "1025-65535", and "tcp" or
/// "udp".
struct PortRule {
    std::string port;
    std::string protocol;
};

/// A zone of firewalld: the rules for the interfaces and source addresses in it.
struct FirewallZone {
    std::string name;
    /// What happens to the rest: "default" and "%%REJECT%%" refuse it, "DROP" ignores it,
    /// "ACCEPT" lets everything in.
    std::string target;
    std::vector<std::string> interfaces;
    std::vector<std::string> sources;
    /// Named services it lets in, such as ssh.
    std::vector<std::string> services;
    /// Ports it lets in besides those of its services.
    std::vector<PortRule> ports;
    bool masquerade = false;
    /// The zone of every interface that is in no other zone.
    bool is_default = false;
    /// firewalld didn't tell its rules: the server editions of Fedora show them only to an
    /// administrator (polkit), the desktops to everyone.
    bool is_hidden = false;
};

/// A service of firewalld, such as ssh, as the ports it stands for.
struct FirewallService {
    std::vector<PortRule> ports;
};

/// The zones that are in use (and the default one), with the ports of the services they let in.
struct Firewall {
    std::vector<FirewallZone> zones;
    std::map<std::string, FirewallService, std::less<>> services;
};

/// The facts about each zone, with its name as the item. "lets in" has the ports of its services
/// and its own ports, as "22/tcp, 1025-65535/udp". "rules" is "hidden" if firewalld keeps them to
/// itself.
void firewall_facts(const Firewall& firewall, FactList& facts);

/// A device with a firmware that fwupd knows, and the version that waits for it.
struct Firmware {
    std::string id;
    std::string name;
    std::string vendor;
    std::string version;
    std::uint64_t flags = 0;
    /// Empty if there is no newer one.
    std::string update;
};

/// The facts about each device whose firmware has an update, with its name as the item.
void firmware_facts(const std::vector<Firmware>& devices, FactList& facts);

/// Services, scopes, sockets and timers that are there, and every unit that failed. Not the many
/// targets, devices and mounts, nor what is stopped (ADR 0028).
[[nodiscard]] bool is_shown(const UnitRow& row) noexcept;

/// The facts about one unit, with its name as the item.
void unit_facts(const UnitRow& row, const UnitDetails& details, FactList& facts);

/// How a service is locked in, as facts about it: who it runs as, which protections are on and
/// which are off, how many rights it keeps, and which devices it may open.
void lock_facts(std::string_view name, const ServiceLock& lock, FactList& facts);

/// When a timer elapses, and what it starts then, as facts about it.
void timer_facts(std::string_view name, const TimerDetails& timer, FactList& facts);

/// A connection to a message bus. Closed by its destructor.
class Bus {
public:
    /// The system bus, at its usual place.
    [[nodiscard]] static std::expected<Bus, std::error_code> system();
    /// A bus over a socket that the caller made, such as one end of a socketpair.
    [[nodiscard]] static std::expected<Bus, std::error_code> over(common::UniqueFd socket);

    /// systemd's list of units.
    [[nodiscard]] std::expected<std::vector<UnitRow>, std::error_code> list_units() const;
    /// The properties of one unit that UnitDetails holds. Properties of another type than systemd
    /// gives them are left out.
    [[nodiscard]] std::expected<UnitDetails, std::error_code>
    unit_details(std::string_view object) const;
    /// How systemd locks in a service.
    [[nodiscard]] std::expected<ServiceLock, std::error_code>
    service_lock(std::string_view object) const;
    /// What a timer starts, and when.
    [[nodiscard]] std::expected<TimerDetails, std::error_code>
    timer_details(std::string_view object) const;
    /// Where a socket unit listens.
    [[nodiscard]] std::expected<SocketDetails, std::error_code>
    socket_details(std::string_view object) const;
    /// When the phases of this boot ended.
    [[nodiscard]] std::expected<BootTimes, std::error_code> boot_times() const;
    /// logind's list of sessions, with the properties of each.
    [[nodiscard]] std::expected<std::vector<Session>, std::error_code> sessions() const;
    /// The well-known names on the bus and who owns them; not the unique names (":1.42") that
    /// every connection has.
    [[nodiscard]] std::expected<std::vector<BusName>, std::error_code> bus_names() const;
    /// The settings of firewalld, if it runs. Asking doesn't start it.
    [[nodiscard]] std::expected<Firewall, std::error_code> firewall() const;
    /// The devices whose firmware fwupd can update, if it runs. Asking doesn't start it.
    [[nodiscard]] std::expected<std::vector<Firmware>, std::error_code> firmware() const;
    /// Drops what others sent while a call waited for its answer: anyone may send a signal to this
    /// connection, and sd-bus keeps such messages until they are processed.
    void drop_unasked() const;

    Bus(Bus&&) noexcept;
    Bus& operator=(Bus&&) noexcept;
    Bus(const Bus&) = delete;
    Bus& operator=(const Bus&) = delete;
    ~Bus();

private:
    explicit Bus(::sd_bus* bus) noexcept : bus_{bus} {}
    ::sd_bus* bus_;
};

/// Asks systemd for its units and logind for its sessions, and then again and again, `interval`
/// apart, until a stop is requested. While the bus can't be reached, it tries again each time and
/// sends nothing.
void follow_system_bus(std::chrono::milliseconds interval,
                       const std::function<void(model::Batch)>& sink, const std::stop_token& stop);

} // namespace procpolis::sources
