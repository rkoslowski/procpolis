#pragma once

#include <procpolis/model/observation.hpp>
#include <procpolis/sources/fact_parsers.hpp>
#include <procpolis/sources/system_root.hpp>

#include <chrono>
#include <functional>
#include <span>
#include <stop_token>
#include <string_view>

namespace procpolis::sources {

/// Reads one group of facts (ADR 0015).
struct FactReader {
    std::string_view group;
    void (*read)(const SystemRoot&, FactList&);
};

/// What changes all the time: processors, memory, interrupts. Microseconds each.
[[nodiscard]] std::span<const FactReader> vital_facts() noexcept;

/// What every control group uses: ten small files for each of some hundred groups.
[[nodiscard]] std::span<const FactReader> group_facts() noexcept;

/// What changes rarely or takes long to read: sensors, the battery, the kernel and its settings,
/// system images.
[[nodiscard]] std::span<const FactReader> slow_facts() noexcept;

/// Devices that can come and go while the system runs. For follow_devices() (hotplug.hpp).
[[nodiscard]] std::span<const FactReader> device_facts() noexcept;

/// Reads one group now.
[[nodiscard]] proto::Facts read_facts(const SystemRoot& root, const FactReader& reader);

/// Reads all groups at once, and then again and again, `interval` apart, until a stop is requested.
/// Blocks, so it needs a thread of its own. A read that has begun is finished first.
void follow_facts(const SystemRoot& root, std::span<const FactReader> readers,
                  std::chrono::milliseconds interval, const std::function<void(model::Batch)>& sink,
                  const std::stop_token& stop);

} // namespace procpolis::sources
