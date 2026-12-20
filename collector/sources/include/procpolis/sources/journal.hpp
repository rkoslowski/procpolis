#pragma once

#include <procpolis/model/observation.hpp>
#include <procpolis/sources/fact_parsers.hpp>

#include <chrono>
#include <cstdint>
#include <deque>
#include <functional>
#include <map>
#include <stop_token>
#include <string>

namespace procpolis::sources {

/// The fields of a journal entry that the city uses (ADR 0031).
struct JournalEntry {
    /// Microseconds since the Unix epoch.
    std::uint64_t time = 0;
    /// 0 emergency, 1 alert, 2 critical, 3 error, 4 warning; above that the city doesn't look.
    int priority = 6;
    /// _TRANSPORT: kernel, journal, syslog, stdout, audit, driver.
    std::string transport;
    /// _SYSTEMD_UNIT: the unit whose process wrote it.
    std::string unit;
    /// UNIT, which systemd itself sets when it writes about a unit ("Failed with result ...").
    std::string about_unit;
    /// SYSLOG_IDENTIFIER, or else _COMM.
    std::string program;
    std::string message;
};

/// A core dump, as systemd-coredump wrote it to the journal. Neither the stack nor the message,
/// which contains the stack.
struct CoreDump {
    std::uint64_t time = 0;
    /// COREDUMP_EXE: the program that crashed.
    std::string program;
    /// COREDUMP_SIGNAL_NAME, such as SIGSEGV.
    std::string signal;
    std::uint32_t pid = 0;
    /// COREDUMP_UNIT: the unit it ran in.
    std::string unit;
};

/// Where an entry shows in the city: "kernel", a unit, or else its program. Empty for none.
[[nodiscard]] std::string journal_item(const JournalEntry& entry);

/// Warnings and errors of the last `window`, by where they show, and the core dumps of this boot,
/// by program. Holds at most 200 places and 100 programs, and counts at most 1000 entries per place
/// (then "at least"): a storm of messages must not fill the sensor's memory.
class JournalMarks {
public:
    explicit JournalMarks(std::chrono::seconds window)
        : window_{std::chrono::duration_cast<std::chrono::microseconds>(window)} {}

    void add(const JournalEntry& entry);
    void add(const CoreDump& dump);

    /// Forgets what is older than the window, then writes the fact groups. "journal": per place
    /// errors, warnings, the last message, its priority and time. "crashes": per program how often
    /// it crashed, with the signal, time, process and unit of the last time.
    void facts(std::uint64_t now, FactList& journal, FactList& crashes);

private:
    struct Marks {
        /// Time and whether it was an error (or worse), oldest first.
        std::deque<std::pair<std::uint64_t, bool>> times;
        std::string last;
        std::uint64_t last_at = 0;
        int last_priority = 0;
    };
    struct Crashes {
        std::uint32_t times = 0;
        CoreDump last;
    };

    std::chrono::microseconds window_;
    std::map<std::string, Marks, std::less<>> marks_;
    std::map<std::string, Crashes, std::less<>> crashes_;
};

/// Reads the journal until a stop is requested: warnings and errors of the system journal from an
/// hour ago on, core dumps of all journals since this boot began. Sends "journal" and "crashes"
/// when something came, at most once a second, and once a minute so that old marks go. Blocks.
void follow_journal(const std::function<void(model::Batch)>& sink, const std::stop_token& stop);

} // namespace procpolis::sources
