// procpolis-inspect: replays a recording and says what is in it (ADR 0014).

#include <procpolis/common/files.hpp>
#include <procpolis/record/reader.hpp>
#include <procpolis/record/replay.hpp>
#include <procpolis/record/snapshot.hpp>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <exception>
#include <filesystem>
#include <optional>
#include <print>
#include <span>
#include <string_view>
#include <vector>

namespace {

using namespace procpolis;

constexpr std::string_view kUsage =
    "usage: procpolis-inspect [--canonical] FILE\n"
    "\n"
    "Replays a recording, checks it and says what is in it.\n"
    "\n"
    "  --canonical   print the final state instead, one line per entity. It contains the names\n"
    "                of all recorded files\n";

struct Outcome {
    record::Summary summary;
    proto::Snapshot state;
    std::size_t unread_bytes{};
    std::optional<record::ReplayError> error;
};

void print_report(const Outcome& outcome, std::size_t file_bytes) {
    constexpr double kMegabyte = 1e6;
    constexpr double kNanosPerSecond = 1e9;
    const record::Summary& seen = outcome.summary;
    std::println("size          {:.1f} MB", static_cast<double>(file_bytes) / kMegabyte);
    std::println("duration      {:.1f} s",
                 static_cast<double>(seen.last_ns - seen.first_ns) / kNanosPerSecond);
    std::println("keyframes     {}", seen.keyframes);
    std::println("live frames   {} ({} entities created or changed, {} deleted)", seen.live_frames,
                 seen.changed, seen.deleted);
    if (seen.starts + seen.ends + seen.lost > 0) {
        std::println("processes     {} programs started, {} processes ended, {} more not reported",
                     seen.starts, seen.ends, seen.lost);
    }
    if (seen.denials > 0) {
        std::println("denials       {} reported by SELinux", seen.denials);
    }
    if (seen.signals > 0) {
        std::println("signals       {} sent to other processes", seen.signals);
    }
    if (seen.accesses > 0) {
        std::println("accesses      {} to files", seen.accesses);
    }
    std::size_t facts = 0;
    for (const proto::Facts& group : outcome.state.facts) {
        facts += group.entries.size();
    }
    std::println(
        "final state   {} files and folders, {} processes, {} mounts, {} facts in {} groups",
        outcome.state.entities.size(), outcome.state.processes.size(), outcome.state.mounts.size(),
        facts, outcome.state.facts.size());
    std::println("state         {:016x}", record::state_hash(outcome.state));
    if (seen.gaps > 0) {
        std::println("gaps          {}: the disk was too slow, so changes are missing", seen.gaps);
    }
    if (seen.contradictions > 0) {
        std::println("WRONG         {} keyframes contradict the changes before them",
                     seen.contradictions);
    }
    if (outcome.unread_bytes > 0) {
        std::println("cut off       the last {} bytes are not a complete message",
                     outcome.unread_bytes);
    }
}

int run(std::span<const std::string_view> args) {
    const bool canonical = !args.empty() && args.front() == "--canonical";
    if (canonical) {
        args = args.subspan(1);
    }
    if (args.size() != 1 || args.front().starts_with('-')) {
        const bool help = args.size() == 1 && (args.front() == "--help" || args.front() == "-h");
        std::print(help ? stdout : stderr, "{}", kUsage);
        return help ? 0 : 2;
    }
    const auto file = common::MappedFile::open(std::filesystem::path{args.front()});
    if (!file) {
        std::println(stderr, "procpolis-inspect: {}: {}", args.front(), file.error().message());
        return 2;
    }

    record::RecordingReader reader{file->bytes()};
    record::Replay replay;
    Outcome outcome;
    while (const auto message = reader.next()) {
        if (const auto applied = replay.apply(*message); !applied) {
            outcome.error = applied.error();
            break;
        }
    }
    outcome.summary = replay.summary();
    outcome.state = replay.snapshot();
    outcome.unread_bytes = reader.rest().size();

    if (canonical) {
        record::write_canonical(outcome.state, [](std::string_view line) {
            std::fwrite(line.data(), 1, line.size(), stdout);
        });
    } else if (outcome.summary.keyframes > 0) {
        print_report(outcome, file->bytes().size());
    }
    if (outcome.error) {
        std::println(stderr, "procpolis-inspect: stopped early: {}",
                     record::to_string(*outcome.error));
        return 1;
    }
    if (outcome.summary.keyframes == 0) {
        std::println(stderr, "procpolis-inspect: {}: not a recording, or an empty one",
                     args.front());
        return 1;
    }
    return outcome.summary.contradictions > 0 ? 1 : 0;
}

} // namespace

int main(int argc, char** argv) {
    try {
        const std::span raw{argv, static_cast<std::size_t>(argc)};
        const std::vector<std::string_view> args(raw.begin() + std::min(argc, 1), raw.end());
        return run(args);
    } catch (const std::exception& e) {
        std::fputs("procpolis-inspect: fatal: ", stderr);
        std::fputs(e.what(), stderr);
        std::fputs("\n", stderr);
        return 1;
    }
}
