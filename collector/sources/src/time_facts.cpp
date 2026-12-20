#include "time_facts.hpp"

#include <sys/timex.h>

#include <algorithm>
#include <string>

namespace procpolis::sources {

void read_clock(const SystemRoot& root, FactList& facts) {
    // modes = 0 only asks; changing the clock would need CAP_SYS_TIME, which the sensor never has.
    ::timex clock{};
    const int state = ::adjtimex(&clock);
    if (state >= 0) {
        parse_clock(state, clock, facts);
    }
    facts.text("system clock", "source",
               root.read_word("sys/devices/system/clocksource/clocksource0/current_clocksource"));
}

void read_scheduled_jobs(const SystemRoot& root, FactList& facts) {
    if (const auto crontab = root.read("etc/crontab")) {
        facts.number("/etc/crontab", "jobs", static_cast<double>(count_cron_jobs(*crontab)));
    }
    for (const auto& name : root.list("etc/cron.d")) {
        if (const auto file = root.read("etc/cron.d/" + name)) {
            facts.number("/etc/cron.d/" + name, "jobs",
                         static_cast<double>(count_cron_jobs(*file)));
        }
    }
    for (const auto* folder :
         {"etc/cron.hourly", "etc/cron.daily", "etc/cron.weekly", "etc/cron.monthly"}) {
        if (const auto scripts = root.list(folder); !scripts.empty()) {
            facts.number(std::string{"/"} + folder, "jobs", static_cast<double>(scripts.size()));
        }
    }
    // The crontabs of users are theirs: only who has one, not what is in it.
    std::string users;
    for (const auto& user : root.list("var/spool/cron")) {
        users += users.empty() ? "" : ", ";
        users += user;
    }
    facts.text("/var/spool/cron", "users with a crontab", users);
    const auto waiting = std::ranges::count_if(root.list("var/spool/at"), [](const auto& name) {
        return !name.starts_with('.') && name != "spool";
    });
    if (waiting > 0) {
        facts.number("/var/spool/at", "jobs", static_cast<double>(waiting));
    }
}

} // namespace procpolis::sources
