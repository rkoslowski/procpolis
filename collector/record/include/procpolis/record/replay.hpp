#pragma once

#include <procpolis/proto/messages.hpp>

#include <boost/unordered/unordered_flat_map.hpp>

#include <cstddef>
#include <cstdint>
#include <expected>
#include <map>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace procpolis::record {

enum class ReplayError : std::uint8_t {
    Malformed,     ///< Not a valid message.
    NotARecording, ///< The first message isn't Hello.
    WrongVersion,  ///< Recorded with another protocol version.
    Unexpected,    ///< A message that has no place here, such as a live frame inside a keyframe.
    MissingFrames, ///< A live frame that doesn't continue the state before it.
};

[[nodiscard]] std::string_view to_string(ReplayError error) noexcept;

/// What was seen while replaying.
struct Summary {
    std::size_t live_frames{};
    std::size_t keyframes{};
    /// Entities that live frames created or changed, and those they deleted.
    std::size_t changed{};
    std::size_t deleted{};
    /// What happened to processes in the meantime, and how much more there was.
    std::size_t starts{};
    std::size_t ends{};
    std::size_t lost{};
    std::size_t denials{};
    std::size_t signals{};
    std::size_t accesses{};
    /// Keyframes that jump over ticks, because the recorder had fallen behind.
    std::size_t gaps{};
    /// Keyframes that contradict the state built from the frames before them. Always a bug.
    std::size_t contradictions{};
    /// Wall clock of the first and the last frame, in nanoseconds since the Unix epoch.
    std::int64_t first_ns{};
    std::int64_t last_ns{};
};

/// A client without a screen: applies the messages of a stream and keeps the resulting state.
class Replay {
public:
    /// Applies the next message. After an error the state is still that of the last good one.
    [[nodiscard]] std::expected<void, ReplayError> apply(std::span<const std::uint8_t> message);

    /// The state after the last complete keyframe or live frame.
    [[nodiscard]] proto::Snapshot snapshot() const;
    [[nodiscard]] const Summary& summary() const noexcept { return summary_; }

private:
    struct Known {
        std::uint32_t parent{};
        std::string name;
        proto::FsMeta meta;

        bool operator==(const Known&) const = default;
    };
    struct State {
        std::uint64_t tick{};
        boost::unordered_flat_map<std::uint32_t, Known> entities;
        proto::Coverage coverage;
        std::vector<proto::MountEntry> mounts;
        std::map<std::string, proto::Facts> facts;
        boost::unordered_flat_map<std::uint32_t, proto::ProcessEntity> processes;
        /// When the latest pass over all processes began, and what they used then.
        std::optional<std::uint64_t> usage_ns;
        boost::unordered_flat_map<std::uint32_t, proto::Usage> usage;
        boost::unordered_flat_map<std::uint32_t, proto::ProcessActivity> activities;
        boost::unordered_flat_map<std::uint32_t, proto::SocketInfo> sockets;

        void apply(proto::Delta delta);
        bool operator==(const State&) const = default;
    };

    [[nodiscard]] std::expected<void, ReplayError> apply(proto::FrameContent frame);

    bool greeted_{false};
    std::optional<State> state_;
    /// A keyframe of which only some parts have arrived.
    std::optional<State> incoming_;
    Summary summary_;
};

} // namespace procpolis::record
