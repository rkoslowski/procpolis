// libFuzzer target: a recording can be damaged, and nothing private may slip through because of it.
// Build with `cmake --preset fuzz`, run with `just fuzz redact`.

#include <procpolis/record/reader.hpp>
#include <procpolis/redact/leak_check.hpp>
#include <procpolis/redact/redactor.hpp>

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <span>
#include <string_view>

namespace {

namespace proto = procpolis::proto;
namespace redact = procpolis::redact;

template <typename Use>
void each_frame(std::span<const std::uint8_t> data, Use use) {
    procpolis::record::RecordingReader reader{data};
    while (const auto message = reader.next()) {
        const auto decoded = proto::decode(*message, proto::kMaxServerMessageBytes);
        if (!decoded || (*decoded)->body_as_Frame() == nullptr) {
            continue;
        }
        if (auto content = proto::read_frame(*(*decoded)->body_as_Frame())) {
            use(*content);
        }
    }
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    redact::Redactor redactor;
    each_frame({data, size}, [&](const auto& frame) { redactor.learn(frame.delta); });
    each_frame({data, size}, [&](auto& frame) {
        redactor.apply(frame.delta);
        const auto bytes = proto::encode_again(frame);
        if (!proto::decode(bytes, proto::kMaxServerMessageBytes)) {
            std::abort();
        }
    });
    // The rules by themselves, with any text.
    // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): bytes as text
    const std::string_view text{reinterpret_cast<const char*>(data), size};
    const auto redacted = redactor.path("/home/" + std::string{text});
    (void)redactor.unit(text);
    (void)redactor.network_interface(text);
    (void)redact::Redactor::label(text);
    (void)redact::Redactor::address(text);
    (void)redact::is_plain(text);
    // No name in anybody's home stays unless the allow-list has it.
    if (text.size() > 8 && !text.contains('/') && redacted.contains(text)) {
        std::abort();
    }
    return 0;
}
