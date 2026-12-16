#include <procpolis/record/reader.hpp>

#include <procpolis/proto/messages.hpp>

namespace procpolis::record {

std::optional<std::span<const std::uint8_t>> RecordingReader::next() noexcept {
    constexpr std::size_t kPrefix = sizeof(flatbuffers::uoffset_t);
    constexpr std::size_t kAlignment = 8; // of doubles and 64-bit integers, the largest there are
    if (rest_.size() < kPrefix) {
        return std::nullopt;
    }
    const std::size_t size =
        kPrefix + flatbuffers::ReadScalar<flatbuffers::uoffset_t>(rest_.data());
    if (size > rest_.size() || size > proto::kMaxServerMessageBytes || size % kAlignment != 0) {
        return std::nullopt;
    }
    const auto message = rest_.first(size);
    rest_ = rest_.subspan(size);
    return message;
}

} // namespace procpolis::record
