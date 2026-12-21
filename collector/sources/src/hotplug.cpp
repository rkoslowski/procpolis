#include <procpolis/common/log.hpp>
#include <procpolis/sources/facts.hpp>
#include <procpolis/sources/hotplug.hpp>

#include <poll.h>
#include <systemd/sd-device.h>

#include <algorithm>
#include <memory>
#include <system_error>
#include <thread>
#include <utility>

namespace procpolis::sources {

void HotplugLog::observe(const proto::Facts& devices, double now) {
    Devices found;
    for (const auto& entry : devices.entries) {
        auto& [name, kind] = found[entry.item];
        if (entry.key == "model" || entry.key == "name") {
            name = entry.text;
        } else if (entry.key == "kind") {
            kind = entry.text;
        }
    }
    const auto known = known_.find(devices.name);
    if (known == known_.end()) {
        known_.emplace(devices.name, std::move(found));
        return;
    }
    for (const auto& [item, device] : known->second) {
        if (!found.contains(item)) {
            note(devices.name + '/' + item, {.at = now, .vanished = true, .device = device});
        }
    }
    for (const auto& [item, device] : found) {
        if (!known->second.contains(item)) {
            note(devices.name + '/' + item, {.at = now, .vanished = false, .device = {}});
        }
    }
    known->second = std::move(found);
}

void HotplugLog::note(const std::string& item, Event event) {
    constexpr std::size_t kMaxEvents = 100;
    events_.insert_or_assign(item, std::move(event));
    if (events_.size() > kMaxEvents) {
        events_.erase(std::ranges::min_element(events_, {},
                                               [](const auto& known) { return known.second.at; }));
    }
}

FactList HotplugLog::facts(double now) {
    const auto oldest = now - static_cast<double>(window_.count());
    std::erase_if(events_, [&](const auto& known) { return known.second.at < oldest; });
    FactList facts;
    for (const auto& [item, event] : events_) {
        facts.number(item, event.vanished ? "vanished at" : "appeared at", event.at,
                     proto::FactUnit::UnixTime);
        facts.text(item, "name", event.device.name);
        facts.text(item, "kind", event.device.kind);
    }
    return facts;
}

namespace {

struct CloseMonitor {
    void operator()(sd_device_monitor* monitor) const { sd_device_monitor_unref(monitor); }
};
using Monitor = std::unique_ptr<sd_device_monitor, CloseMonitor>;

/// A netlink socket on which udev tells what it is done with. The kernel announces devices itself
/// as well, but earlier: udev hasn't written down their names then. The message format is systemd's
/// own business, so its library reads it. The kernel drops what the filter doesn't want.
common::Result<Monitor> watch_devices() {
    sd_device_monitor* opened = nullptr;
    int result = sd_device_monitor_new(&opened);
    Monitor monitor{opened};
    for (const char* subsystem : {"pci", "usb", "input", "block"}) {
        if (result >= 0) {
            result =
                sd_device_monitor_filter_add_match_subsystem_devtype(opened, subsystem, nullptr);
        }
    }
    if (result >= 0) {
        result = sd_device_monitor_filter_update(opened);
    }
    if (result < 0) {
        return std::unexpected{std::error_code{-result, std::system_category()}};
    }
    return monitor;
}

/// Waits until `due`, or until shortly after udev said something.
void wait_for_news(sd_device_monitor* monitor, std::chrono::steady_clock::time_point due,
                   const std::stop_token& stop) {
    constexpr std::chrono::milliseconds kWake{250}; // how soon a stop is noticed
    // One keyboard is a dozen devices for the kernel, and udev announces them one by one.
    constexpr std::chrono::milliseconds kGather{300};
    pollfd ready{.fd = monitor == nullptr ? -1 : sd_device_monitor_get_fd(monitor),
                 .events = POLLIN,
                 .revents = 0};
    while (!stop.stop_requested() && std::chrono::steady_clock::now() < due) {
        if (::poll(&ready, 1, static_cast<int>(kWake.count())) > 0) {
            std::this_thread::sleep_for(kGather);
            // What they say doesn't matter: the devices are read again in any case, also when some
            // messages were lost (an error).
            sd_device* device = nullptr;
            while (sd_device_monitor_receive(monitor, &device) > 0) {
                sd_device_unref(std::exchange(device, nullptr));
            }
            return;
        }
    }
}

} // namespace

void follow_devices(const SystemRoot& root, std::chrono::milliseconds interval,
                    const std::function<void(model::Batch)>& sink, const std::stop_token& stop) {
    constexpr std::chrono::minutes kWindow{10};
    // Before the first reading, so that nothing in between is missed.
    const auto monitor = watch_devices();
    if (!monitor) {
        common::log_error("devices that come and go are noticed late: {}",
                          monitor.error().message());
    }
    HotplugLog log{kWindow};
    while (!stop.stop_requested()) {
        const auto due = std::chrono::steady_clock::now() + interval;
        const std::chrono::duration<double> now =
            std::chrono::system_clock::now().time_since_epoch();
        model::Batch batch;
        for (const FactReader& reader : device_facts()) {
            batch.facts.push_back(read_facts(root, reader));
            log.observe(batch.facts.back(), now.count());
        }
        batch.facts.push_back({.name = "hotplug",
                               .read_ns = batch.facts.back().read_ns,
                               .entries = log.facts(now.count()).take()});
        sink(std::move(batch));
        wait_for_news(monitor ? monitor->get() : nullptr, due, stop);
    }
}

} // namespace procpolis::sources
