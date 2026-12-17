#include <procpolis/record/reader.hpp>
#include <procpolis/record/replay.hpp>
#include <procpolis/record/snapshot.hpp>
#include <procpolis/server/recorder.hpp>
#include <procpolis/sources/fs_source.hpp>

#include <procpolis/common/files.hpp>

#include "temp_dir.hpp"

#include <boost/asio/co_spawn.hpp>
#include <boost/asio/detached.hpp>
#include <boost/asio/executor_work_guard.hpp>
#include <boost/asio/io_context.hpp>
#include <boost/asio/post.hpp>

#include <catch2/catch_test_macros.hpp>

#include <fcntl.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <format>
#include <fstream>
#include <string>
#include <thread>
#include <utility>

namespace asio = boost::asio;
namespace common = procpolis::common;
namespace model = procpolis::model;
namespace proto = procpolis::proto;
namespace record = procpolis::record;
namespace server = procpolis::server;
using namespace std::chrono_literals;

namespace {

/// A world stream and a recorder on threads of their own, as in the server.
class Recording {
public:
    explicit Recording(common::UniqueFd file) : recorder_{std::move(file), stream_} {
        recorder_.start();
    }

    server::WorldStream& stream() { return stream_; }

    /// Ends the recording and returns the state of the model.
    proto::Snapshot finish() {
        recorder_.finish();
        record_thread_.join();
        // After what is still queued: a recording that failed didn't wait for the model.
        asio::post(model_loop_, [this] { model_loop_.stop(); });
        model_thread_.join();
        return stream_.world().snapshot();
    }

private:
    asio::io_context model_loop_{1};
    asio::executor_work_guard<asio::io_context::executor_type> keep_running_{
        model_loop_.get_executor()};
    server::WorldStream stream_{model_loop_};
    server::Recorder recorder_;
    std::jthread model_thread_{[this] { model_loop_.run(); }};
    std::jthread record_thread_{[this] { recorder_.run(); }};
};

struct Played {
    std::uint64_t hash{};
    record::Summary summary;
};

/// Replays a file. Fails the test if anything in it is wrong.
Played play(const std::filesystem::path& path) {
    const auto file = common::MappedFile::open(path);
    REQUIRE(file.has_value());
    record::RecordingReader reader{file->bytes()};
    record::Replay replay;
    while (const auto message = reader.next()) {
        REQUIRE(replay.apply(*message).has_value());
    }
    CHECK(reader.rest().empty());
    CHECK(replay.summary().contradictions == 0);
    CHECK(replay.summary().gaps == 0);
    return {.hash = record::state_hash(replay.snapshot()), .summary = replay.summary()};
}

constexpr model::FileKey kRoot{.dev = 1, .ino = 1};

/// The root directory with `count` files whose names are as long as Linux allows.
model::Batch long_names(std::uint64_t first_inode, std::size_t count, double size) {
    model::Batch batch;
    batch.roots.push_back({.name = "/r", .key = kRoot, .meta = {.kind = proto::EntityKind::Dir}});
    for (std::uint64_t i = 0; i < count; ++i) {
        auto name = std::format("{:->255}", first_inode + i);
        batch.sightings.push_back(
            {.dir = kRoot,
             .entry = {.name = std::move(name),
                       .key = {.dev = 1, .ino = first_inode + i},
                       .meta = {.kind = proto::EntityKind::File, .size = size}}});
    }
    return batch;
}

} // namespace

TEST_CASE("A recording ends in the state of the model, with a keyframe now and then") {
    const procpolis::test::TempDir dir;
    auto file = common::create_private_file(dir / "a.ppr");
    REQUIRE(file.has_value());
    Recording recording{std::move(*file)};
    // About 0.7 MB of changes each, a little apart so that they land in different ticks.
    for (int i = 0; i < 12; ++i) {
        recording.stream().post(long_names(10, 2000, i));
        std::this_thread::sleep_for(50ms);
    }
    recording.stream().post(long_names(5000, 1, 7)); // right before the end
    const auto hash = record::state_hash(recording.finish());

    const auto played = play(dir / "a.ppr");
    CHECK(played.hash == hash);
    CHECK(played.summary.live_frames > 2);
    CHECK(played.summary.keyframes > 2);
    // At most about as much for keyframes as for changes.
    CHECK(played.summary.keyframes <= played.summary.live_frames + 1);
}

TEST_CASE("A full disk stops the recording, but not the stream") {
    Recording recording{common::UniqueFd{::open("/dev/full", O_WRONLY | O_CLOEXEC)}};
    recording.stream().post(long_names(10, 5, 1));
    CHECK(recording.finish().entities.size() == 6);
}

TEST_CASE("A recording in a watched folder doesn't record itself") {
    const procpolis::test::TempDir dir;
    std::ofstream{dir / "before"} << "1";
    auto file = common::create_private_file(dir / "self.ppr");
    REQUIRE(file.has_value());
    auto roots = procpolis::sources::open_roots(std::array{dir.path()});
    REQUIRE(roots.has_value());
    asio::io_context fs_loop{1};
    server::WorldStream* stream = nullptr;
    const auto own = procpolis::sources::key_of_file(dir / "self.ppr");
    REQUIRE(own.has_value());
    procpolis::sources::FsSource source{
        std::move(*roots), [&](model::Batch batch) { stream->post(std::move(batch)); }, {*own}};

    Recording recording{std::move(*file)};
    stream = &recording.stream();
    source.scan({});
    asio::co_spawn(fs_loop, source.follow(), asio::detached);
    fs_loop.run_for(200ms);
    std::ofstream{dir / "after"} << "2";
    std::filesystem::rename(dir / "self.ppr", dir / "moved.ppr");
    fs_loop.run_for(500ms); // plenty of time for a loop, at 30 frames per second
    const auto state = recording.finish();

    const auto has = [&](std::string_view name) {
        return std::ranges::contains(state.entities, name, &proto::FsEntity::name);
    };
    CHECK(has("before"));
    CHECK(has("after"));
    CHECK_FALSE(has("self.ppr"));
    CHECK_FALSE(has("moved.ppr"));
    const auto played = play(dir / "moved.ppr");
    CHECK(played.hash == record::state_hash(state));
    CHECK(played.summary.live_frames < 8);
}
