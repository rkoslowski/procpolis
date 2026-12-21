#pragma once

#include <procpolis/model/observation.hpp>
#include <procpolis/sources/fact_parsers.hpp>
#include <procpolis/sources/system_root.hpp>

#include <chrono>
#include <functional>
#include <map>
#include <stop_token>
#include <string>

namespace procpolis::sources {

/// Which devices came and went lately, found by comparing each reading of a group with the one
/// before. The first reading of a group is no news.
class HotplugLog {
public:
    explicit HotplugLog(std::chrono::seconds window) : window_{window} {}

    /// `now` is in seconds since the Unix epoch.
    void observe(const proto::Facts& devices, double now);

    /// Forgets what is older than the window, then writes the group "hotplug". Its items are
    /// "group/device", with "appeared at", or "vanished at" and what the device was: its own facts
    /// are gone by then. At most 100, the latest.
    [[nodiscard]] FactList facts(double now);

private:
    struct Device {
        std::string name;
        std::string kind;
    };
    struct Event {
        double at = 0;
        bool vanished = false;
        Device device;
    };
    using Devices = std::map<std::string, Device, std::less<>>;

    void note(const std::string& item, Event event);

    std::chrono::seconds window_;
    std::map<std::string, Devices, std::less<>> known_;
    /// The last thing that happened to each device.
    std::map<std::string, Event, std::less<>> events_;
};

/// Reads the devices (device_facts()) and sends them with the group "hotplug": at once, whenever
/// udev has dealt with a device that came, went or changed, and at least every `interval`. Blocks.
void follow_devices(const SystemRoot& root, std::chrono::milliseconds interval,
                    const std::function<void(model::Batch)>& sink, const std::stop_token& stop);

} // namespace procpolis::sources
