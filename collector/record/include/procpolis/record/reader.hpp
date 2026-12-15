#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>

namespace procpolis::record {

/// Splits a recording into its messages, using nothing but their size prefixes (ADR 0014).
///
/// std::generator would make this a plain loop, but then there is no good place for rest().
class RecordingReader {
public:
    /// `bytes` is the whole file and must outlive the reader. Maps or buffers are aligned well
    /// enough for decode().
    explicit RecordingReader(std::span<const std::uint8_t> bytes) noexcept : rest_{bytes} {}

    /// The next message with its size prefix. Nothing at the end, or if what follows is cut off or
    /// not a message.
    [[nodiscard]] std::optional<std::span<const std::uint8_t>> next() noexcept;

    /// What next() has not returned. If this isn't empty after the last message, the file is
    /// damaged, or the recorder was stopped in the middle of a message.
    [[nodiscard]] std::span<const std::uint8_t> rest() const noexcept { return rest_; }

private:
    std::span<const std::uint8_t> rest_;
};

} // namespace procpolis::record
