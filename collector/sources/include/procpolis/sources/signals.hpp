#pragma once

#include <procpolis/common/result.hpp>
#include <procpolis/model/observation.hpp>
#include <procpolis/proto/messages.hpp>

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <expected>
#include <functional>
#include <memory>
#include <optional>
#include <span>
#include <stop_token>
#include <string>
#include <vector>

// Who sends signals to whom, and whom the kernel ends because memory ran out (ADR 0032).

namespace procpolis::sources {

/// Understands one record of the program in the kernel (bpf/signal_record.h). Nothing if it is
/// none.
[[nodiscard]] std::optional<proto::Signal> parse_signal(std::span<const std::byte> record);

/// Lets the kernel tell about signals. Without this, nobody can say why a program ended: /proc
/// shows only signals that a process hasn't got yet, and never who sent them.
class SignalWatch {
public:
    /// Loads the program into the kernel. Needs CAP_BPF and CAP_PERFMON, and only here. Returns a
    /// message if it isn't possible.
    [[nodiscard]] static std::expected<SignalWatch, std::string> load();

    /// Until it is on, nothing is reported.
    void turn(bool on);

    /// Waits until something has happened, but not longer than `timeout`, and returns it in order.
    [[nodiscard]] common::Result<std::vector<proto::Signal>>
    read(std::chrono::milliseconds timeout);

    /// How many have not been reported because nobody read them in time. Only ever grows.
    [[nodiscard]] std::uint64_t lost() const;

    /// Whether it also hears when memory runs out. Kernels before 6.8 don't say whom that hits.
    [[nodiscard]] bool sees_victims() const;

private:
    struct Parts;
    struct Free {
        void operator()(Parts* parts) const;
    };
    SignalWatch() = default;
    std::unique_ptr<Parts, Free> parts_;
};

/// Reads until a stop is requested, and sends what it reads as pulses.
void follow_signals(SignalWatch& watch, const std::function<void(model::Batch)>& sink,
                    const std::stop_token& stop);

} // namespace procpolis::sources
