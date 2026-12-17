#include <procpolis/sources/syscalls.hpp>

#include "bpf_errors.hpp"
#include "repeat.hpp"
#include "syscall_names.hpp"

#include <bpf/libbpf.h>
#include <syscall_counts.h>
#include <syscalls.skel.h>

#include <algorithm>
#include <atomic>
#include <format>
#include <string_view>
#include <utility>
#include <vector>

namespace procpolis::sources {

void list_syscalls(std::span<const std::uint64_t> counts, std::size_t numbers, FactList& facts) {
    for (std::size_t number = 0; number < numbers; ++number) {
        double sum = 0;
        for (std::size_t i = number; i < counts.size(); i += numbers) {
            sum += static_cast<double>(counts[i]);
        }
        if (sum == 0) {
            continue;
        }
        const auto* const call = std::ranges::find(kSyscalls, number, &Syscall::number);
        if (call != kSyscalls.end()) {
            facts.counter(call->kind, call->name, sum);
        } else if (number == SYSCALL_32_BIT) {
            facts.counter("32-bit programs", "all calls", sum);
        } else if (number == SYSCALL_UNKNOWN) {
            facts.counter("other", "unknown numbers", sum);
        } else {
            facts.counter("other", std::format("number {}", number), sum);
        }
    }
}

void SyscallCounter::Free::operator()(syscalls_bpf* program) const {
    syscalls_bpf::destroy(program);
}

std::expected<SyscallCounter, std::string> SyscallCounter::load() {
    collect_bpf_complaints();
    SyscallCounter counter;
    counter.program_.reset(syscalls_bpf::open_and_load());
    if (!counter.program_) {
        return std::unexpected{explain_bpf_failure("loading the eBPF program")};
    }
    if (syscalls_bpf::attach(counter.program_.get()) != 0) {
        return std::unexpected{explain_bpf_failure("attaching the eBPF program")};
    }
    return counter;
}

void SyscallCounter::read(FactList& facts) const {
    auto& shared = program_->bss->counts;
    const auto processors = std::clamp(libbpf_num_possible_cpus(), 1, SYSCALL_PROCESSORS);
    std::vector<std::uint64_t> counts;
    counts.reserve(static_cast<std::size_t>(processors) * SYSCALL_NUMBERS);
    for (auto& row : std::span{shared}.first(static_cast<std::size_t>(processors))) {
        for (auto& count : row) {
            // The kernel writes there at the same time. It doesn't matter that some numbers are a
            // moment older than others.
            counts.push_back(std::atomic_ref{count}.load(std::memory_order_relaxed));
        }
    }
    list_syscalls(counts, SYSCALL_NUMBERS, facts);
}

void follow_syscalls(const SyscallCounter& counter, std::chrono::milliseconds interval,
                     const std::function<void(model::Batch)>& sink, const std::stop_token& stop) {
    repeat(interval, stop, [&] {
        const auto now = std::chrono::steady_clock::now().time_since_epoch();
        FactList facts;
        counter.read(facts);
        model::Batch batch;
        batch.facts.push_back(
            {.name = "system calls",
             .read_ns = static_cast<std::uint64_t>(
                 std::chrono::duration_cast<std::chrono::nanoseconds>(now).count()),
             .entries = std::move(facts).take()});
        sink(std::move(batch));
    });
}

} // namespace procpolis::sources
