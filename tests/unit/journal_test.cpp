#include <procpolis/sources/journal.hpp>

#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <string>
#include <vector>

using procpolis::sources::CoreDump;
using procpolis::sources::FactList;
using procpolis::sources::journal_item;
using procpolis::sources::JournalEntry;
using procpolis::sources::JournalMarks;

namespace {

using Entries = std::vector<procpolis::proto::FactEntry>;

constexpr std::uint64_t kSecond = 1'000'000;
constexpr std::uint64_t kMinute = 60 * kSecond;
constexpr std::uint64_t kHour = 60 * kMinute;
constexpr std::uint64_t kNow = 1'700'000'000 * kSecond;

/// "item|key|value" for each fact, numbers as integers.
std::vector<std::string> lines(const Entries& entries) {
    std::vector<std::string> result;
    for (const auto& entry : entries) {
        result.push_back(entry.item + '|' + entry.key + '|' +
                         (entry.text.empty()
                              ? std::to_string(static_cast<std::int64_t>(entry.number))
                              : entry.text));
    }
    return result;
}

JournalEntry entry(std::string unit, int priority, std::uint64_t time, std::string message) {
    return {.time = time,
            .priority = priority,
            .transport = "journal",
            .unit = std::move(unit),
            .about_unit = "",
            .program = "prog",
            .message = std::move(message)};
}

struct Facts {
    Entries journal;
    Entries crashes;
};

Facts facts_of(JournalMarks& marks, std::uint64_t now = kNow) {
    FactList journal;
    FactList crashes;
    marks.facts(now, journal, crashes);
    return {.journal = std::move(journal).take(), .crashes = std::move(crashes).take()};
}

} // namespace

TEST_CASE("A journal entry shows at the kernel, at the unit it is about, or at its program",
          "[journal]") {
    auto kernel = entry("", 4, kNow, "");
    kernel.transport = "kernel";
    kernel.program = "kernel";
    CHECK(journal_item(kernel) == "kernel");
    // systemd writes about a unit with UNIT=; its own unit is init.scope.
    auto about = entry("init.scope", 3, kNow, "");
    about.about_unit = "web.service";
    CHECK(journal_item(about) == "web.service");
    CHECK(journal_item(entry("db.service", 4, kNow, "")) == "db.service");
    CHECK(journal_item(entry("", 4, kNow, "")) == "prog");
    auto nobody = entry("", 4, kNow, "");
    nobody.program.clear();
    CHECK(journal_item(nobody).empty());
}

TEST_CASE("Warnings and errors of the last hour mark where they come from", "[journal]") {
    JournalMarks marks{std::chrono::hours{1}};
    marks.add(entry("web.service", 4, kNow - (30 * kMinute), "slow"));
    marks.add(entry("web.service", 3, kNow - (10 * kSecond), "failed to bind"));
    marks.add(entry("web.service", 6, kNow, "just information")); // not a warning: left out
    marks.add(entry("old.service", 2, kNow - (2 * kHour), "long ago"));

    const auto facts = facts_of(marks);
    CHECK(lines(facts.journal) ==
          std::vector<std::string>{"web.service|errors|1", "web.service|warnings|1",
                                   "web.service|last message|failed to bind",
                                   "web.service|last priority|error",
                                   "web.service|last at|1699999990"});
    // An hour later, the marks are gone.
    CHECK(facts_of(marks, kNow + kHour).journal.empty());
}

TEST_CASE("The journal keeps a bounded number of places and entries", "[journal]") {
    JournalMarks marks{std::chrono::hours{1}};
    for (int i = 0; i < 250; ++i) {
        marks.add(entry("unit-" + std::to_string(i) + ".service", 4,
                        kNow - 1000 * kSecond + static_cast<std::uint64_t>(i), "x"));
    }
    for (int i = 0; i < 1500; ++i) {
        marks.add(entry("storm.service", 4, kNow - kSecond, "again"));
    }
    const auto journal = facts_of(marks).journal;
    const auto places =
        std::ranges::count_if(journal, [](const auto& e) { return e.key == "errors"; });
    CHECK(places == 200);
    // The first places to arrive were the quietest, and made room.
    CHECK(std::ranges::none_of(journal, [](const auto& e) { return e.item == "unit-0.service"; }));
    const auto storm = std::ranges::find_if(
        journal, [](const auto& e) { return e.item == "storm.service" && e.key == "warnings"; });
    REQUIRE(storm != journal.end());
    CHECK(storm->number == 1000);
}

TEST_CASE("Core dumps say which program crashed, how often, and with which signal", "[journal]") {
    JournalMarks marks{std::chrono::hours{1}};
    marks.add(CoreDump{.time = kNow - (5 * kHour),
                       .program = "/usr/bin/editor",
                       .signal = "SIGABRT",
                       .pid = 10,
                       .unit = "user@1000.service"});
    marks.add(CoreDump{.time = kNow - kSecond,
                       .program = "/usr/bin/editor",
                       .signal = "SIGSEGV",
                       .pid = 42,
                       .unit = "user@1000.service"});
    marks.add(CoreDump{.time = kNow, .program = "", .signal = "SIGSEGV", .pid = 1, .unit = ""});
    // Crashes stay for the whole boot, not only for the window of the marks.
    CHECK(lines(facts_of(marks, kNow + (10 * kHour)).crashes) ==
          std::vector<std::string>{"/usr/bin/editor|times|2", "/usr/bin/editor|signal|SIGSEGV",
                                   "/usr/bin/editor|last at|1699999999",
                                   "/usr/bin/editor|process ID|42",
                                   "/usr/bin/editor|unit|user@1000.service"});
}
