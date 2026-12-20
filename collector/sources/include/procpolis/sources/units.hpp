#pragma once

#include <procpolis/common/unique_fd.hpp>
#include <procpolis/model/observation.hpp>
#include <procpolis/sources/fact_parsers.hpp>

#include <chrono>
#include <cstdint>
#include <expected>
#include <functional>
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
};

/// Services and scopes that are there, and every unit that failed. Not the many targets, devices
/// and mounts, nor what is stopped (ADR 0028).
[[nodiscard]] bool is_shown(const UnitRow& row) noexcept;

/// The facts about one unit, with its name as the item.
void unit_facts(const UnitRow& row, const UnitDetails& details, FactList& facts);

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

/// Asks systemd for its units, and then again and again, `interval` apart, until a stop is
/// requested. While the bus can't be reached, it tries again each time and sends nothing.
void follow_units(std::chrono::milliseconds interval, const std::function<void(model::Batch)>& sink,
                  const std::stop_token& stop);

} // namespace procpolis::sources
