#pragma once

#include <procpolis/common/result.hpp>
#include <procpolis/common/unique_fd.hpp>
#include <procpolis/model/observation.hpp>
#include <procpolis/sources/lives.hpp>
#include <procpolis/sources/process_parsers.hpp>
#include <procpolis/sources/system_root.hpp>

#include <boost/unordered/unordered_flat_map.hpp>

#include <chrono>
#include <cstdint>
#include <functional>
#include <span>
#include <stop_token>
#include <string>

namespace procpolis::sources {

/// Reads /proc/PID of every process, again and again (ADR 0017).
///
/// What always changes is read in every pass: that is one file per process. Only those that have
/// done nothing for a while are looked at in every fourth pass. On a desktop that is almost
/// everyone, and it halves the cost. The rest is read when a process is new or has changed its
/// name, as it does when it starts another program, and now and then for everyone. What it has open
/// takes longest: that is read along with the rest, but only if it has done something since.
///
/// The directory and that one file stay open for as long as the process lives. Once it has ended,
/// reading from them fails, even if another process has its PID by then. So nothing is ever mixed
/// up, which would be possible with a path per file. It also takes a third of the time.
class ProcessSource {
public:
    /// `system` must outlive the source.
    explicit ProcessSource(const SystemRoot& system) : system_{system} {}

    /// One pass. Fails only if this process can't look at any others, for example because it has
    /// too many files open. Without the error, that would look as if they had all ended.
    [[nodiscard]] common::Result<model::ProcessPass> read();

    /// Looks only at these, between two passes. Fails as above.
    [[nodiscard]] common::Result<model::ProcessPass> look(std::span<const std::uint32_t> pids);

    /// It runs another program now, so the next look at it has to read everything.
    void renew(std::uint32_t pid);

    [[nodiscard]] bool knows(std::uint32_t pid) const { return known_.contains(pid); }

private:
    struct Known {
        common::UniqueFd dir;
        common::UniqueFd stat;
        std::string name;
        std::uint64_t seen{};   ///< The last pass it was in.
        std::uint64_t active{}; ///< The last pass in which it was new or had used anything.
        /// The last two passes in which its activity was read.
        std::uint64_t inspected{};
        std::uint64_t inspected_before{};
        std::uint32_t named_threads{}; ///< How many there were when their names were read.
        std::string thread_names;
        /// Its code was read again after it had time to load all of it.
        bool code_settled{};
        /// What the last look at it found, without details.
        model::ProcessSighting sighting;
    };

    [[nodiscard]] common::Result<model::ProcessSighting> read_one(int proc, std::uint32_t pid);
    /// Adds what the process has done and has open, if that can have changed.
    void read_activity(Known& known, const ProcessStat& stat, const ProcessStatus& status,
                       model::ProcessSighting& sighting) const;

    /// Which files with code the process has in its memory, without `program`, and how much of its
    /// memory it could write and run. This takes long (the kernel walks through all regions, and
    /// holds a lock on them meanwhile), so it isn't done in every look.
    [[nodiscard]] std::optional<model::LoadedCode>
    read_code(const Known& known, const std::optional<model::FileKey>& program);

    const SystemRoot& system_;
    struct Library {
        std::uint64_t inode{};
        model::FileKey key;
    };
    /// By path. Most processes have the same ones.
    boost::unordered_flat_map<std::string, Library> libraries_;
    boost::unordered_flat_map<std::uint32_t, Known> known_;
    std::uint64_t passes_{0};
};

/// Makes a pass every `interval` until a stop is requested. Blocks, so it needs a thread of its
/// own.
///
/// With `lives`, it also says what the kernel reports meanwhile, and looks at those that begin or
/// end right away. /proc remains the truth about who is there: an event is only the reason to look
/// (ADR 0021).
void follow_processes(const SystemRoot& system, std::chrono::milliseconds interval,
                      LifeWatch* lives, const std::function<void(model::Batch)>& sink,
                      const std::stop_token& stop);

} // namespace procpolis::sources
