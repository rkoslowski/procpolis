#include <procpolis/proto/messages.hpp>

#include <chrono>
#include <limits>
#include <stdexcept>

namespace procpolis::proto {

namespace {

Bytes finish(flatbuffers::FlatBufferBuilder& fbb, flatbuffers::Offset<Message> message) {
    // Size-prefixed: the same bytes work on the wire and appended to a recording (ADR 0004).
    FinishSizePrefixedMessageBuffer(fbb, message);
    const auto span = fbb.GetBufferSpan();
    return {span.begin(), span.end()};
}

std::uint64_t mono_ns() {
    const auto since_boot = std::chrono::steady_clock::now().time_since_epoch();
    return static_cast<std::uint64_t>(
        std::chrono::duration_cast<std::chrono::nanoseconds>(since_boot).count());
}

std::int64_t wall_ns() {
    const auto since_epoch = std::chrono::system_clock::now().time_since_epoch();
    return std::chrono::duration_cast<std::chrono::nanoseconds>(since_epoch).count();
}

std::uint32_t checked_u32(std::size_t value) {
    if (value > std::numeric_limits<std::uint32_t>::max()) {
        // A programmer error: keyframes are chunked far below 4 GiB.
        throw std::length_error("procpolis: name blob exceeds 4 GiB");
    }
    return static_cast<std::uint32_t>(value);
}

} // namespace

Bytes encode_auth(std::string_view token) {
    flatbuffers::FlatBufferBuilder fbb{128};
    const auto auth = CreateAuth(fbb, fbb.CreateString(token));
    return finish(fbb, CreateMessage(fbb, Body::Auth, auth.Union()));
}

Bytes encode_hello() {
    flatbuffers::FlatBufferBuilder fbb{64};
    const auto hello = CreateHello(fbb, kProtocolVersion, kSchemaHash);
    return finish(fbb, CreateMessage(fbb, Body::Hello, hello.Union()));
}

Bytes encode_error(ErrorCode code, std::string_view message) {
    flatbuffers::FlatBufferBuilder fbb{128};
    const auto error = CreateError(fbb, code, fbb.CreateString(message));
    return finish(fbb, CreateMessage(fbb, Body::Error, error.Union()));
}

Bytes encode_keyframe(std::uint64_t tick, std::span<const FsEntity> entities) {
    // Columns first (struct of arrays, ADR 0004), then one FlatBuffers vector per column.
    std::vector<std::uint32_t> ids;
    std::vector<std::uint32_t> parents;
    std::vector<EntityKind> kinds;
    std::vector<double> sizes;
    std::vector<std::uint32_t> modes;
    std::vector<std::uint32_t> name_offsets;
    std::vector<std::uint8_t> names;

    ids.reserve(entities.size());
    parents.reserve(entities.size());
    kinds.reserve(entities.size());
    sizes.reserve(entities.size());
    modes.reserve(entities.size());
    name_offsets.reserve(entities.size() + 1);

    name_offsets.push_back(0);
    for (const FsEntity& entity : entities) {
        ids.push_back(entity.id);
        parents.push_back(entity.parent);
        kinds.push_back(entity.kind);
        sizes.push_back(entity.size);
        modes.push_back(entity.mode);
        for (const char c : entity.name) {
            names.push_back(static_cast<std::uint8_t>(c));
        }
        name_offsets.push_back(checked_u32(names.size()));
    }

    flatbuffers::FlatBufferBuilder fbb{1024 + names.size() + entities.size() * 32};
    const auto creates =
        CreateFsCreatesDirect(fbb, &ids, &parents, &kinds, &sizes, &modes, &name_offsets, &names);
    const auto frame = CreateFrame(fbb, tick, mono_ns(), wall_ns(),
                                   FrameFlags::Keyframe | FrameFlags::KeyframeEnd, creates);
    return finish(fbb, CreateMessage(fbb, Body::Frame, frame.Union()));
}

std::string_view to_string(DecodeError error) noexcept {
    switch (error) {
    case DecodeError::TooSmall:
        return "message too small";
    case DecodeError::TooLarge:
        return "message too large";
    case DecodeError::SizeMismatch:
        return "size prefix does not match the message length";
    case DecodeError::Invalid:
        return "message failed verification";
    }
    return "unknown decode error";
}

std::expected<const Message*, DecodeError> decode(std::span<const std::uint8_t> bytes,
                                                  std::size_t max_size) {
    constexpr std::size_t kPrefix = sizeof(flatbuffers::uoffset_t);
    if (bytes.size() < 2 * kPrefix) {
        return std::unexpected{DecodeError::TooSmall};
    }
    if (bytes.size() > max_size) {
        return std::unexpected{DecodeError::TooLarge};
    }
    // Exactly one message, no trailing bytes: the prefix must match what was received.
    if (flatbuffers::ReadScalar<flatbuffers::uoffset_t>(bytes.data()) != bytes.size() - kPrefix) {
        return std::unexpected{DecodeError::SizeMismatch};
    }
    // The Verifier walks every offset before we read anything, and checks the file identifier.
    flatbuffers::Verifier verifier{bytes.data(), bytes.size()};
    if (!VerifySizePrefixedMessageBuffer(verifier)) {
        return std::unexpected{DecodeError::Invalid};
    }
    return GetSizePrefixedMessage(bytes.data());
}

} // namespace procpolis::proto
