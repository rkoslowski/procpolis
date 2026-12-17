#pragma once

#include <procpolis/model/observation.hpp>
#include <procpolis/sources/lives.hpp>
#include <procpolis/sources/system_root.hpp>

#include <boost/unordered/unordered_flat_map.hpp>

#include <cstdint>
#include <optional>
#include <string>

namespace procpolis::sources {

/// Turns what the kernel says about processes into what the model wants to know: which file was
/// started, and whose end it was. The kernel says neither. So this remembers what every process
/// runs, from its beginning to its end.
class LifeBook {
public:
    /// `system` must outlive the book.
    explicit LifeBook(const SystemRoot& system) : system_{system} {}

    /// Adds an event to `pulses`. Events must come in order.
    void note(const Life& life, model::Pulses& pulses);

    /// Adds what a look at /proc found, for processes that were there before the first event.
    void learn(const model::ProcessSighting& process);

    /// Some events are missing, so nothing in here can be trusted any more.
    void forget() { entries_.clear(); }

private:
    struct Program {
        std::optional<model::FileKey> file;
        std::string path;
    };
    struct Entry {
        Program program;
        std::uint32_t parent_pid{};
        /// It is a copy of its parent, and runs what that one ran.
        bool is_copy{false};
    };

    [[nodiscard]] Program find(std::uint32_t pid, const Exec& exec) const;

    const SystemRoot& system_;
    boost::unordered_flat_map<std::uint32_t, Entry> entries_;
};

} // namespace procpolis::sources
