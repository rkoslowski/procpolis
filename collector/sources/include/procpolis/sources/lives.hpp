#pragma once

#include <procpolis/common/result.hpp>

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <expected>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <utility>
#include <variant>
#include <vector>

// From libbpf and the generated lives.skel.h, which only lives.cpp needs to know.
struct lives_bpf; // NOLINT(readability-identifier-naming)
struct ring_buffer;

namespace procpolis::sources {

/// A new process, as a copy of another one.
struct Fork {
    std::uint32_t parent{};
    bool operator==(const Fork&) const = default;
};

/// A process starts a program.
struct Exec {
    /// The inode of the program. The device is missing on purpose: the kernel and stat() name the
    /// devices of btrfs and overlayfs differently (ADR 0020).
    std::uint64_t inode{};
    /// As it was given to the kernel, so it can be relative. Bytes. Empty if it is not known.
    std::string path;
    bool operator==(const Exec&) const = default;
};

/// The last thread of a process ended.
struct Exit {
    /// As wait() returns it: see WIFEXITED and the others.
    int status{};
    std::chrono::nanoseconds lasted{};
    bool operator==(const Exit&) const = default;
};

/// Something that happened in the life of a process.
struct Life {
    /// CLOCK_MONOTONIC, in nanoseconds.
    std::uint64_t time{};
    std::uint32_t pid{};
    /// When the process began, in nanoseconds of CLOCK_BOOTTIME. /proc/PID/stat has the same, but
    /// in ticks.
    std::uint64_t started{};
    std::variant<Fork, Exec, Exit> event;
    bool operator==(const Life&) const = default;
};

/// Understands one record of the program in the kernel (bpf/life_record.h). Nothing if it is none.
[[nodiscard]] std::optional<Life> parse_life(std::span<const std::byte> record);

/// Lets the kernel tell about every process that begins and ends, and every program that starts.
///
/// Looking at /proc misses whoever lives shorter than the time between two looks. In a build, those
/// are nearly all.
class LifeWatch {
public:
    /// Loads the program into the kernel. Needs CAP_BPF and CAP_PERFMON, and only here: whatever
    /// comes later works without them. Returns a message if it isn't possible.
    [[nodiscard]] static std::expected<LifeWatch, std::string> load();

    /// Until it is on, the program returns at once, and nothing is reported.
    void turn(bool on);

    /// Waits until something has happened, but not longer than `timeout`, and returns it in order.
    /// Never more than a thousand at a time.
    [[nodiscard]] common::Result<std::vector<Life>> read(std::chrono::milliseconds timeout);

    /// How much has not been reported because nobody read it in time. Only ever grows.
    [[nodiscard]] std::uint64_t lost() const;

private:
    // What C gives us is freed by a function of its own. unique_ptr calls it, on every way out.
    struct Free {
        void operator()(lives_bpf* program) const;
        void operator()(ring_buffer* buffer) const;
    };
    /// What the callback of libbpf writes to. It has an address of its own, because that can't
    /// change when the LifeWatch is moved.
    struct Inbox {
        std::vector<Life> lives;
        /// Who ended last. The kernel can report the end of a process with many threads twice.
        std::deque<std::pair<std::uint32_t, std::uint64_t>> ended;
    };
    static int receive(void* inbox, void* data, std::size_t size);

    LifeWatch() = default;

    std::unique_ptr<lives_bpf, Free> program_;
    std::unique_ptr<Inbox> inbox_;
    std::unique_ptr<ring_buffer, Free> buffer_; // last, so it is freed before what it uses
};

} // namespace procpolis::sources
