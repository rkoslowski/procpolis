#pragma once

#include <procpolis/common/result.hpp>
#include <procpolis/model/observation.hpp>
#include <procpolis/sources/system_root.hpp>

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

// Which process reads or writes which file, as it happens (ADR 0032).

namespace procpolis::sources {

/// A process read or wrote a file. The kernel says it once per second for as long as it goes on.
struct Access {
    std::uint64_t inode{};
    std::uint32_t pid{};
    bool written{};
    /// As the process sees it. Raw bytes. Empty if it is too long.
    std::string path;

    bool operator==(const Access&) const = default;
};

/// Understands one record of the program in the kernel (bpf/access_record.h). Nothing if it is
/// none.
[[nodiscard]] std::optional<Access> parse_access(std::span<const std::byte> record);

/// Lets the kernel tell who reads and writes which file. Each read and write of the whole system
/// then takes a little longer, so this is only for those who ask. Files that a program maps into
/// its memory, such as libraries, are read without a call, and so aren't seen.
class AccessWatch {
public:
    /// Loads the program into the kernel. Needs CAP_BPF and CAP_PERFMON, and only here. Returns a
    /// message if it isn't possible.
    [[nodiscard]] static std::expected<AccessWatch, std::string> load();

    /// Until it is on, nothing is reported. What this process itself does never is.
    void turn(bool on);

    /// Waits until something has happened, but not longer than `timeout`, and returns it in order.
    [[nodiscard]] common::Result<std::vector<Access>> read(std::chrono::milliseconds timeout);

private:
    struct Parts;
    struct Free {
        void operator()(Parts* parts) const;
    };
    AccessWatch() = default;
    std::unique_ptr<Parts, Free> parts_;
};

/// Reads until a stop is requested, and sends the files it can find below `system` as pulses.
void follow_accesses(AccessWatch& watch, const SystemRoot& system,
                     const std::function<void(model::Batch)>& sink, const std::stop_token& stop);

} // namespace procpolis::sources
