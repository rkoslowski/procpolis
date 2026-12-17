#pragma once

#include <procpolis/model/observation.hpp>
#include <procpolis/sources/fact_parsers.hpp>

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <expected>
#include <functional>
#include <memory>
#include <span>
#include <stop_token>
#include <string>

// From the generated syscalls.skel.h, which only syscalls.cpp needs to know.
struct syscalls_bpf; // NOLINT(readability-identifier-naming)

namespace procpolis::sources {

/// Adds a counter for every system call that was ever used, with its kind as the item ("memory")
/// and its name as the key ("mmap"). `counts` has a row of `numbers` counts for every processor.
void list_syscalls(std::span<const std::uint64_t> counts, std::size_t numbers, FactList& facts);

/// Lets the kernel count all system calls of all programs (ADR 0022). Every one of them then takes
/// about a tenth of a microsecond longer, for as long as this lives.
class SyscallCounter {
public:
    /// Needs CAP_BPF and CAP_PERFMON, and only here. Returns a message if it isn't possible.
    [[nodiscard]] static std::expected<SyscallCounter, std::string> load();

    /// What was counted since load().
    void read(FactList& facts) const;

private:
    struct Free {
        void operator()(syscalls_bpf* program) const;
    };

    SyscallCounter() = default;

    std::unique_ptr<syscalls_bpf, Free> program_;
};

/// Reads the counts now and then again and again, like follow_facts().
void follow_syscalls(const SyscallCounter& counter, std::chrono::milliseconds interval,
                     const std::function<void(model::Batch)>& sink, const std::stop_token& stop);

} // namespace procpolis::sources
