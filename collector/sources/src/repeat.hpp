#pragma once

#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <mutex>
#include <stop_token>

namespace procpolis::sources {

/// Calls `work` now and then every `interval`, until a stop is requested.
template <typename Work>
void repeat(std::chrono::milliseconds interval, const std::stop_token& stop, Work work) {
    // Nobody ever notifies this condition variable. It is here because its wait ends at once when a
    // stop is requested, which sleep_for would not.
    std::mutex mutex;
    std::condition_variable_any wake;
    auto next = std::chrono::steady_clock::now();
    while (!stop.stop_requested()) {
        work();
        // Always a whole interval later, even if the work took longer than one.
        next = std::max(next + interval, std::chrono::steady_clock::now());
        std::unique_lock lock{mutex};
        wake.wait_until(lock, stop, next, [] { return false; });
    }
}

} // namespace procpolis::sources
