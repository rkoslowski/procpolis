// Fuzz target: what the server does with messages of the sensor. It trusts the sensor more than a
// browser, but a message must never crash it, whoever sent it.

#include <procpolis/ipc/messages.hpp>
#include <procpolis/model/world.hpp>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <span>
#include <string>
#include <utility>
#include <variant>

namespace {

using namespace procpolis;

void apply(model::World& world, const model::Batch& batch) {
    const auto message = ipc::decode(ipc::encode(batch));
    if (!message || std::get<model::Batch>(*message) != batch) {
        std::abort();
    }
    world.apply(batch);
    (void)world.take_delta();
    (void)world.snapshot();
}

/// Makes observations out of any bytes. There are only a few inodes and names, so it soon comes to
/// trees that no filesystem has, such as a directory inside itself.
void observe(std::span<const std::uint8_t> data) {
    const auto next = [&]() -> std::uint8_t {
        if (data.empty()) {
            return 0;
        }
        const auto byte = data.front();
        data = data.subspan(1);
        return byte;
    };
    const auto key = [&] { return model::FileKey{.dev = 1, .ino = next() % 8U, .birth_ns = 0}; };
    const auto entry = [&] {
        model::Entry result;
        const auto byte = next();
        result.name = std::string(1, static_cast<char>('a' + (byte % 4)));
        result.key = key();
        result.meta.kind = byte >= 64 ? proto::EntityKind::Dir : proto::EntityKind::File;
        result.meta.size = byte;
        return result;
    };
    model::World world;
    model::Batch batch;
    while (!data.empty()) {
        switch (next() % 6) {
        case 0:
            batch.roots.push_back(entry());
            break;
        case 1:
            batch.sightings.push_back({.dir = key(), .entry = entry(), .gone = next() % 2 == 1});
            break;
        case 2:
            batch.listings.emplace_back().dir = key();
            break;
        case 3:
            if (!batch.listings.empty()) {
                batch.listings.back().entries.push_back(entry());
            }
            break;
        case 4: {
            if (!batch.processes) {
                batch.processes.emplace();
            }
            auto& process = batch.processes->processes.emplace_back();
            process.pid = next() % 4U;
            process.started = next() % 2U;
            process.parent_pid = next() % 4U;
            if (next() % 2 == 1) {
                process.info.emplace();
                process.program = key();
                process.tracer_pid = next() % 4U;
            }
            break;
        }
        default:
            apply(world, std::exchange(batch, {}));
        }
    }
    apply(world, batch);
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    auto message = ipc::decode({data, size});
    if (message && std::holds_alternative<model::Batch>(*message)) {
        auto& batch = std::get<model::Batch>(*message);
        model::World world;
        world.apply(batch); // twice, because the second time it meets what is there
        (void)world.take_delta();
        world.apply(std::move(batch));
        (void)world.take_delta();
        (void)world.snapshot();
    }
    // Short stories are enough, and many of them find more than a few long ones.
    observe(std::span{data, size}.first(std::min(size, std::size_t{512})));
    return 0;
}
