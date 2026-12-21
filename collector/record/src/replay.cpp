#include <procpolis/record/replay.hpp>

#include <ranges>
#include <utility>

namespace procpolis::record {

namespace {

bool has(proto::FrameFlags flags, proto::FrameFlags flag) {
    return (flags & flag) == flag;
}

} // namespace

std::string_view to_string(ReplayError error) noexcept {
    switch (error) {
    case ReplayError::Malformed:
        return "malformed message";
    case ReplayError::NotARecording:
        return "not a recording";
    case ReplayError::WrongVersion:
        return "recorded with another protocol version";
    case ReplayError::Unexpected:
        return "a message in the wrong place";
    case ReplayError::MissingFrames:
        return "frames are missing";
    }
    return "unknown error";
}

void Replay::State::apply(proto::Delta delta) {
    for (proto::FsEntity& entity : delta.changed) {
        if (entity.id != 0) { // 0 is the ground, never an entity
            entities.insert_or_assign(entity.id, Known{.parent = entity.parent,
                                                       .name = std::string{entity.name},
                                                       .meta = std::move(entity.meta)});
        }
    }
    for (const std::uint32_t id : delta.deleted) {
        entities.erase(id);
    }
    if (delta.coverage) {
        coverage = *delta.coverage;
    }
    if (delta.mounts) {
        mounts = std::move(*delta.mounts);
    }
    for (proto::Facts& group : delta.facts) {
        std::string name = group.name;
        facts.insert_or_assign(std::move(name), std::move(group));
    }
    for (proto::ProcessEntity& process : delta.processes) {
        const std::uint32_t id = process.id;
        processes.insert_or_assign(id, std::move(process));
    }
    if (delta.usage) {
        usage_ns = delta.usage->read_ns;
        for (const proto::UsageEntry& entry : delta.usage->entries) {
            usage.insert_or_assign(entry.id, entry.usage);
        }
    }
    for (proto::ProcessActivity& activity : delta.activities) {
        const std::uint32_t id = activity.id;
        activities.insert_or_assign(id, std::move(activity));
    }
    for (const std::uint32_t id : delta.ended) {
        processes.erase(id);
        usage.erase(id);
        activities.erase(id);
    }
    for (proto::SocketInfo& socket : delta.sockets) {
        const std::uint32_t id = socket.id;
        sockets.insert_or_assign(id, std::move(socket));
    }
    for (const std::uint32_t id : delta.closed) {
        sockets.erase(id);
    }
}

std::expected<void, ReplayError> Replay::apply(std::span<const std::uint8_t> message) {
    const auto decoded = proto::decode(message, proto::kMaxServerMessageBytes);
    if (!decoded) {
        return std::unexpected{greeted_ ? ReplayError::Malformed : ReplayError::NotARecording};
    }
    if (const proto::Hello* hello = (*decoded)->body_as_Hello()) {
        if (greeted_) {
            return std::unexpected{ReplayError::Unexpected};
        }
        // The schema hash may differ: a schema only grows, so older recordings stay readable.
        if (hello->protocol_version() != proto::kProtocolVersion) {
            return std::unexpected{ReplayError::WrongVersion};
        }
        greeted_ = true;
        return {};
    }
    if (!greeted_) {
        return std::unexpected{ReplayError::NotARecording};
    }
    const proto::Frame* frame = (*decoded)->body_as_Frame();
    if (frame == nullptr) {
        return std::unexpected{ReplayError::Unexpected};
    }
    auto content = proto::read_frame(*frame);
    if (!content) {
        return std::unexpected{ReplayError::Malformed};
    }
    return apply(std::move(*content));
}

std::expected<void, ReplayError> Replay::apply(proto::FrameContent frame) {
    if (has(frame.flags, proto::FrameFlags::Keyframe)) {
        // All parts of a keyframe have the same tick, and time never runs backwards.
        if (incoming_ ? incoming_->tick != frame.tick : state_ && frame.tick < state_->tick) {
            return std::unexpected{ReplayError::Unexpected};
        }
        if (!incoming_) {
            incoming_.emplace().tick = frame.tick;
        }
        incoming_->apply(std::move(frame.delta));
        if (has(frame.flags, proto::FrameFlags::KeyframeEnd)) {
            if (state_ && state_->tick < incoming_->tick) {
                ++summary_.gaps;
            } else if (state_ && *state_ != *incoming_) {
                ++summary_.contradictions;
            }
            ++summary_.keyframes;
            state_ = std::exchange(incoming_, std::nullopt);
        }
    } else {
        if (incoming_) {
            return std::unexpected{ReplayError::Unexpected};
        }
        if (!state_ || frame.tick != state_->tick + 1) {
            return std::unexpected{ReplayError::MissingFrames};
        }
        ++summary_.live_frames;
        summary_.changed += frame.delta.changed.size();
        summary_.deleted += frame.delta.deleted.size();
        summary_.starts += frame.delta.happened.starts.size();
        summary_.ends += frame.delta.happened.ends.size();
        summary_.lost += frame.delta.happened.lost;
        summary_.denials += frame.delta.happened.denials.size();
        summary_.signals += frame.delta.happened.signals.size();
        summary_.accesses += frame.delta.happened.accesses.size();
        state_->tick = frame.tick;
        state_->apply(std::move(frame.delta));
    }
    if (summary_.first_ns == 0) {
        summary_.first_ns = frame.wall_ns;
    }
    summary_.last_ns = frame.wall_ns;
    return {};
}

proto::Snapshot Replay::snapshot() const {
    proto::Snapshot snapshot;
    if (state_) {
        snapshot.coverage = state_->coverage;
        snapshot.mounts = state_->mounts;
        snapshot.facts.assign_range(state_->facts | std::views::values);
        snapshot.entities.reserve(state_->entities.size());
        for (const auto& [id, known] : state_->entities) {
            snapshot.entities.push_back(
                {.id = id, .parent = known.parent, .meta = known.meta, .name = known.name});
        }
        snapshot.processes.assign_range(state_->processes | std::views::values);
        if (state_->usage_ns) {
            auto& pass = snapshot.usage.emplace(
                proto::UsagePass{.read_ns = *state_->usage_ns, .entries = {}});
            for (const auto& [id, usage] : state_->usage) {
                pass.entries.push_back({.id = id, .usage = usage});
            }
        }
        snapshot.activities.assign_range(state_->activities | std::views::values);
        snapshot.sockets.assign_range(state_->sockets | std::views::values);
    }
    return snapshot;
}

} // namespace procpolis::record
