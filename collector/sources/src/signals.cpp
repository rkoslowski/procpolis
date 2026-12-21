#include <procpolis/sources/signals.hpp>

#include "bpf_errors.hpp"
#include "repeat.hpp"
#include "ring.hpp"

#include <bpf/libbpf.h>
#include <signal_record.h>
#include <signals.skel.h>

#include <algorithm>
#include <atomic>
#include <cstring>
#include <memory>
#include <span>
#include <string_view>
#include <system_error>
#include <utility>

namespace procpolis::sources {

std::optional<proto::Signal> parse_signal(std::span<const std::byte> record) {
    signal_record raw{};
    if (record.size() < sizeof raw) {
        return std::nullopt;
    }
    std::memcpy(&raw, record.data(), sizeof raw);
    if (raw.cause > SIGNAL_OUT_OF_MEMORY) {
        return std::nullopt;
    }
    const auto text = [](std::span<const char> name) {
        return std::string{name.begin(), std::ranges::find(name, '\0')};
    };
    return proto::Signal{.pid = raw.pid,
                         .command = text(raw.name),
                         .number = raw.number,
                         .cause = static_cast<proto::SignalCause>(raw.cause),
                         .sender_pid = raw.sender,
                         .sender_command = text(raw.sender_name)};
}

struct SignalWatch::Parts {
    struct FreeProgram {
        void operator()(signals_bpf* loaded) const { signals_bpf::destroy(loaded); }
    };
    std::unique_ptr<signals_bpf, FreeProgram> program;
    bool sees_victims{false};
    std::unique_ptr<Ring<proto::Signal, parse_signal>> ring; // last, so it is freed first
};

void SignalWatch::Free::operator()(Parts* parts) const {
    std::default_delete<Parts>{}(parts);
}

std::expected<SignalWatch, std::string> SignalWatch::load() {
    collect_bpf_complaints();
    SignalWatch watch;
    watch.parts_.reset(std::make_unique<Parts>().release());
    Parts& parts = *watch.parts_;
    // First with both, then without the one that not every kernel takes.
    for (const bool victims : {true, false}) {
        parts.program.reset(signals_bpf::open());
        if (!parts.program) {
            return std::unexpected{explain_bpf_failure("reading the eBPF program")};
        }
        bpf_program__set_autoload(parts.program->progs.on_victim, victims);
        if (signals_bpf::load(parts.program.get()) == 0) {
            parts.sees_victims = victims;
            break;
        }
        if (!victims) {
            return std::unexpected{explain_bpf_failure("loading the eBPF program")};
        }
    }
    if (signals_bpf::attach(parts.program.get()) != 0) {
        return std::unexpected{explain_bpf_failure("attaching the eBPF program")};
    }
    parts.ring = std::make_unique<Ring<proto::Signal, parse_signal>>(
        bpf_map__fd(parts.program->maps.records));
    if (!parts.ring->is_open()) {
        return std::unexpected{explain_bpf_failure("mapping the buffer of the eBPF program")};
    }
    return watch;
}

void SignalWatch::turn(bool on) {
    while (on && !read(std::chrono::milliseconds{0}).value_or({}).empty()) {
    }
    std::atomic_ref{parts_->program->bss->watching}.store(on ? 1 : 0, std::memory_order_relaxed);
}

std::uint64_t SignalWatch::lost() const {
    return std::atomic_ref{parts_->program->bss->lost}.load(std::memory_order_relaxed);
}

bool SignalWatch::sees_victims() const {
    return parts_->sees_victims;
}

common::Result<std::vector<proto::Signal>> SignalWatch::read(std::chrono::milliseconds timeout) {
    return parts_->ring->read(timeout);
}

void follow_signals(SignalWatch& watch, const std::function<void(model::Batch)>& sink,
                    const std::stop_token& stop) {
    // Shorter than it takes the city to notice that a process has ended: a signal is often the last
    // thing that happens to one, and the model should still know who that is.
    constexpr std::chrono::milliseconds kGather{10};
    constexpr std::chrono::milliseconds kPatience{500}; // how long a stop may have to wait
    watch.turn(true);
    auto lost = watch.lost();
    repeat(kGather, stop, [&] {
        auto signals = watch.read(kPatience);
        if (!signals) {
            throw std::system_error{signals.error(), "reading the signals the kernel reports"};
        }
        const auto lost_before = std::exchange(lost, watch.lost());
        if (!signals->empty() || lost != lost_before) {
            model::Batch batch;
            batch.pulses.signals = std::move(*signals);
            batch.pulses.lost_signals = static_cast<std::uint32_t>(lost - lost_before);
            sink(std::move(batch));
        }
    });
    watch.turn(false);
}

} // namespace procpolis::sources
