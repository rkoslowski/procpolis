#pragma once

#include <procpolis/sources/fact_parsers.hpp>
#include <procpolis/sources/system_root.hpp>

namespace procpolis::sources {

/// The system clock: whether it is synchronized, how far off it may be, and its source.
void read_clock(const SystemRoot& root, FactList& facts);

/// cron and at, where they exist: how many jobs, from which files. Never what a job runs.
void read_scheduled_jobs(const SystemRoot& root, FactList& facts);

} // namespace procpolis::sources
