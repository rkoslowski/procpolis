// libFuzzer target: everything a client can send passes through proto::decode first.
// Build with `cmake --preset fuzz`, run with `just fuzz client_message`.

#include <procpolis/proto/messages.hpp>

#include <cstddef>
#include <cstdint>
#include <span>
#include <vector>

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    namespace proto = procpolis::proto;
    if (size == 0) {
        return 0;
    }
    const std::span input{data, size};

    // A message is only looked at if its 4-byte size prefix equals the length that follows, and
    // random mutations almost never produce that. So the first byte picks a mode: odd means the
    // harness writes a correct prefix, so mutations reach the FlatBuffers Verifier; even means
    // the bytes go in unchanged. The copy also gives the buffer the alignment a real receive
    // buffer has.
    std::vector<std::uint8_t> message(input.begin() + 1, input.end());
    if ((input[0] & 1U) != 0 && message.size() >= 4) {
        const auto body = static_cast<std::uint32_t>(message.size() - 4);
        message[0] = static_cast<std::uint8_t>(body);
        message[1] = static_cast<std::uint8_t>(body >> 8U);
        message[2] = static_cast<std::uint8_t>(body >> 16U);
        message[3] = static_cast<std::uint8_t>(body >> 24U);
    }

    const auto decoded = proto::decode(message, proto::kMaxClientMessageBytes);
    if (!decoded) {
        return 0;
    }
    // Whatever the Verifier accepted must be safe to read in full.
    std::size_t sink = 0;
    if (const auto* auth = (*decoded)->body_as_Auth(); auth != nullptr && auth->token()) {
        sink += auth->token()->size();
    }
    if (const auto* frame = (*decoded)->body_as_Frame(); frame != nullptr && frame->fs_creates()) {
        if (const auto* names = frame->fs_creates()->names(); names != nullptr) {
            for (const auto byte : *names) {
                sink += byte;
            }
        }
    }
    if (const auto* error = (*decoded)->body_as_Error(); error != nullptr && error->message()) {
        sink += error->message()->size();
    }
    volatile std::size_t keep = sink; // stops the compiler from optimizing the reads away
    (void)keep;
    return 0;
}
