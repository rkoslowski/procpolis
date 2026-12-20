#include <procpolis/common/log.hpp>
#include <procpolis/sources/journal.hpp>

#include <poll.h>
#include <systemd/sd-id128.h>
#include <systemd/sd-journal.h>

#include <algorithm>
#include <array>
#include <cerrno>
#include <charconv>
#include <ctime>
#include <expected>
#include <memory>
#include <string_view>
#include <system_error>
#include <utility>

namespace procpolis::sources {

namespace {

constexpr std::size_t kMaxPlaces = 200;
constexpr std::size_t kMaxPrograms = 100;
constexpr std::size_t kMaxTimes = 1000;

constexpr std::array<std::string_view, 5> kPriorities{"emergency", "alert", "critical", "error",
                                                      "warning"};

/// What systemd-coredump writes for each core dump (MESSAGE_ID in its catalog).
constexpr const char* kCoreDump = "MESSAGE_ID=fc2e22bc6ee647b6b90729ab34a250b1";

double seconds(std::uint64_t micros) {
    return static_cast<double>(micros) / 1e6;
}

struct JournalClose {
    void operator()(sd_journal* journal) const noexcept { sd_journal_close(journal); }
};
using Journal = std::unique_ptr<sd_journal, JournalClose>;

/// The value of a field of the current entry; empty if it has none.
std::string field(sd_journal* journal, const char* name) {
    const void* data = nullptr;
    std::size_t length = 0;
    if (sd_journal_get_data(journal, name, &data, &length) < 0) {
        return {};
    }
    const std::string_view text{static_cast<const char*>(data), length}; // "NAME=value"
    const auto equals = text.find('=');
    return equals == std::string_view::npos ? std::string{} : std::string{text.substr(equals + 1)};
}

template <typename Number>
Number number(const std::string& text) {
    Number value{};
    std::from_chars(text.data(), text.data() + text.size(), value);
    return value;
}

std::uint64_t realtime_now() {
    timespec now{};
    ::clock_gettime(CLOCK_REALTIME, &now);
    return (static_cast<std::uint64_t>(now.tv_sec) * 1'000'000) +
           (static_cast<std::uint64_t>(now.tv_nsec) / 1000);
}

std::uint64_t entry_time(sd_journal* journal) {
    std::uint64_t time = 0;
    sd_journal_get_realtime_usec(journal, &time);
    return time;
}

JournalEntry read_entry(sd_journal* journal) {
    auto program = field(journal, "SYSLOG_IDENTIFIER");
    return {.time = entry_time(journal),
            .priority = number<int>(field(journal, "PRIORITY")),
            .transport = field(journal, "_TRANSPORT"),
            .unit = field(journal, "_SYSTEMD_UNIT"),
            .about_unit = field(journal, "UNIT"),
            .program = program.empty() ? field(journal, "_COMM") : std::move(program),
            .message = field(journal, "MESSAGE")};
}

CoreDump read_dump(sd_journal* journal) {
    return {.time = entry_time(journal),
            .program = field(journal, "COREDUMP_EXE"),
            .signal = field(journal, "COREDUMP_SIGNAL_NAME"),
            .pid = number<std::uint32_t>(field(journal, "COREDUMP_PID")),
            .unit = field(journal, "COREDUMP_UNIT")};
}

/// Opens journal files with `flags`, keeping entries that match all of `matches` (the same field
/// given twice means either).
std::expected<Journal, std::error_code> open(int flags,
                                             std::initializer_list<std::string_view> matches) {
    sd_journal* raw = nullptr;
    const int r = sd_journal_open(&raw, flags);
    if (r < 0) {
        return std::unexpected{std::error_code{-r, std::system_category()}};
    }
    Journal journal{raw};
    // sd-journal leaves out files it may not read, without a word.
    if (sd_journal_has_runtime_files(raw) <= 0 && sd_journal_has_persistent_files(raw) <= 0) {
        return std::unexpected{std::make_error_code(std::errc::permission_denied)};
    }
    for (const auto match : matches) {
        if (const int m = sd_journal_add_match(raw, match.data(), match.size()); m < 0) {
            return std::unexpected{std::error_code{-m, std::system_category()}};
        }
    }
    constexpr std::size_t kLongest = 4096; // a message longer than any fact may be
    sd_journal_set_data_threshold(raw, kLongest);
    return journal;
}

} // namespace

std::string journal_item(const JournalEntry& entry) {
    if (entry.transport == "kernel") {
        return "kernel";
    }
    if (!entry.about_unit.empty()) {
        return entry.about_unit;
    }
    return entry.unit.empty() ? entry.program : entry.unit;
}

void JournalMarks::add(const JournalEntry& entry) {
    if (entry.priority < 0 || entry.priority > 4) {
        return;
    }
    auto item = journal_item(entry);
    if (item.empty()) {
        return;
    }
    auto found = marks_.find(item);
    if (found == marks_.end()) {
        if (marks_.size() >= kMaxPlaces) {
            // The place that was quiet the longest makes room.
            marks_.erase(std::ranges::min_element(
                marks_, {}, [](const auto& place) { return place.second.last_at; }));
        }
        found = marks_.emplace(std::move(item), Marks{}).first;
    }
    auto& marks = found->second;
    marks.times.emplace_back(entry.time, entry.priority <= 3);
    if (marks.times.size() > kMaxTimes) {
        marks.times.pop_front();
    }
    if (entry.time >= marks.last_at) {
        marks.last = entry.message;
        marks.last_at = entry.time;
        marks.last_priority = entry.priority;
    }
}

void JournalMarks::add(const CoreDump& dump) {
    if (dump.program.empty()) {
        return;
    }
    auto found = crashes_.find(dump.program);
    if (found == crashes_.end()) {
        if (crashes_.size() >= kMaxPrograms) {
            crashes_.erase(std::ranges::min_element(
                crashes_, {}, [](const auto& program) { return program.second.last.time; }));
        }
        found = crashes_.emplace(dump.program, Crashes{}).first;
    }
    ++found->second.times;
    if (dump.time >= found->second.last.time) {
        found->second.last = dump;
    }
}

void JournalMarks::facts(std::uint64_t now, FactList& journal, FactList& crashes) {
    const auto window = static_cast<std::uint64_t>(window_.count());
    const std::uint64_t since = now > window ? now - window : 0;
    std::erase_if(marks_, [&](auto& place) {
        auto& times = place.second.times;
        while (!times.empty() && times.front().first < since) {
            times.pop_front();
        }
        return times.empty();
    });
    for (const auto& [item, marks] : marks_) {
        const auto errors =
            std::ranges::count_if(marks.times, [](const auto& t) { return t.second; });
        journal.number(item, "errors", static_cast<double>(errors));
        journal.number(item, "warnings", static_cast<double>(std::ssize(marks.times) - errors));
        journal.text(item, "last message", marks.last);
        journal.text(item, "last priority",
                     kPriorities.at(static_cast<std::size_t>(marks.last_priority)));
        journal.number(item, "last at", seconds(marks.last_at), proto::FactUnit::UnixTime);
    }
    for (const auto& [program, crashed] : crashes_) {
        const auto& last = crashed.last;
        crashes.number(program, "times", crashed.times);
        crashes.text(program, "signal", last.signal);
        crashes.number(program, "last at", seconds(last.time), proto::FactUnit::UnixTime);
        if (last.pid > 0) {
            crashes.number(program, "process ID", last.pid);
        }
        crashes.text(program, "unit", last.unit);
    }
}

void follow_journal(const std::function<void(model::Batch)>& sink, const std::stop_token& stop) {
    constexpr std::chrono::hours kWindow{1};
    // Warnings and errors only from the system journal: the users' own journals hold what their
    // apps say. Core dumps from all of them, since a crashed app's dump goes to its user's journal.
    auto warnings = open(SD_JOURNAL_LOCAL_ONLY | SD_JOURNAL_SYSTEM,
                         {"PRIORITY=0", "PRIORITY=1", "PRIORITY=2", "PRIORITY=3", "PRIORITY=4"});
    sd_id128_t boot{};
    std::array<char, SD_ID128_STRING_MAX> id{};
    sd_id128_get_boot(&boot);
    const std::string this_boot = std::string{"_BOOT_ID="} + sd_id128_to_string(boot, id.data());
    if (!warnings) {
        common::log_error("the journal is not shown: {}", warnings.error().message());
        return;
    }
    auto dumps = open(SD_JOURNAL_LOCAL_ONLY, {kCoreDump, this_boot});
    if (!dumps) {
        common::log_error("the journal is not shown: {}", dumps.error().message());
        return;
    }
    sd_journal* const recent = warnings->get();
    sd_journal* const crashes = dumps->get();
    // Called before reading, so that nothing written in between is missed.
    const auto watch = [](sd_journal* journal) {
        const int fd = sd_journal_get_fd(journal);
        return pollfd{.fd = fd,
                      .events = static_cast<short>(fd < 0 ? 0 : sd_journal_get_events(journal)),
                      .revents = 0};
    };
    std::array<pollfd, 2> ready{watch(recent), watch(crashes)};
    sd_journal_seek_realtime_usec(recent,
                                  realtime_now() - std::chrono::microseconds{kWindow}.count());
    sd_journal_seek_head(crashes);

    JournalMarks marks{kWindow};
    const auto send = [&] {
        FactList journal;
        FactList crashed;
        marks.facts(realtime_now(), journal, crashed);
        const auto now = std::chrono::steady_clock::now().time_since_epoch();
        const auto read_ns = static_cast<std::uint64_t>(
            std::chrono::duration_cast<std::chrono::nanoseconds>(now).count());
        model::Batch batch;
        batch.facts.push_back(
            {.name = "journal", .read_ns = read_ns, .entries = std::move(journal).take()});
        batch.facts.push_back(
            {.name = "crashes", .read_ns = read_ns, .entries = std::move(crashed).take()});
        sink(std::move(batch));
    };
    bool changed = true;
    auto sent = std::chrono::steady_clock::time_point{};
    while (!stop.stop_requested()) {
        while (sd_journal_next(recent) > 0) {
            marks.add(read_entry(recent));
            changed = true;
        }
        while (sd_journal_next(crashes) > 0) {
            marks.add(read_dump(crashes));
            changed = true;
        }
        const auto now = std::chrono::steady_clock::now();
        constexpr std::chrono::seconds kOften{1};
        constexpr std::chrono::minutes kSeldom{1};
        if ((changed && now - sent >= kOften) || now - sent >= kSeldom) {
            send();
            sent = now;
            changed = false;
        }
        constexpr int kWakeMs = 250; // how soon a stop is noticed
        if (::poll(ready.data(), ready.size(), kWakeMs) > 0) {
            sd_journal_process(recent);
            sd_journal_process(crashes);
        }
    }
}

} // namespace procpolis::sources
