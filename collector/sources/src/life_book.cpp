#include <procpolis/sources/life_book.hpp>

#include "fs_ops.hpp"

#include <procpolis/common/unique_fd.hpp>

#include <fcntl.h>
#include <sys/stat.h>
#include <sys/wait.h>

#include <chrono>
#include <format>
#include <utility>
#include <variant>

namespace procpolis::sources {

LifeBook::Program LifeBook::find(std::uint32_t pid, const Exec& exec) const {
    const auto file_at = [&](const std::string& path) -> std::optional<model::FileKey> {
        const auto file = system_.open(path, O_PATH);
        struct statx info{};
        // The inode tells whether it is the right file. At this path, a container has another one
        // than we do, and somebody may have replaced it since.
        if (!file || ::statx(file->get(), "", AT_EMPTY_PATH, STATX_INO | STATX_BTIME, &info) != 0 ||
            info.stx_ino != exec.inode) {
            return std::nullopt;
        }
        return key_of(info);
    };
    std::optional<model::FileKey> file;
    if (exec.path.starts_with('/')) {
        file = file_at(exec.path);
    }
    if (!file) {
        // Leads to the file wherever it is, but only for as long as the process runs.
        file = file_at(std::format("proc/{}/exe", pid));
    }
    return {.file = file, .path = exec.path};
}

void LifeBook::note(const Life& life, model::Pulses& pulses) {
    if (const auto* fork = std::get_if<Fork>(&life.event)) {
        const auto parent = entries_.find(fork->parent);
        entries_.insert_or_assign(
            life.pid,
            Entry{.program = parent == entries_.end() ? Program{} : parent->second.program,
                  .parent_pid = fork->parent,
                  .is_copy = true});
    } else if (const auto* exec = std::get_if<Exec>(&life.event)) {
        Entry& entry = entries_[life.pid];
        entry.program = find(life.pid, *exec);
        entry.is_copy = false;
        pulses.starts.push_back({.program = entry.program.file,
                                 .path = entry.program.path,
                                 .parent_pid = entry.parent_pid});
    } else if (const auto* exit = std::get_if<Exit>(&life.event)) {
        const auto known = entries_.find(life.pid);
        Entry entry = known == entries_.end() ? Entry{.program = {}, .is_copy = true}
                                              : std::move(known->second);
        if (known != entries_.end()) {
            entries_.erase(known);
        }
        // Shells make copies of themselves all the time, for every pair of brackets. Their ends say
        // nothing about a program. But when one is killed, as browsers' helpers are, that matters.
        if (!entry.is_copy || WIFSIGNALED(exit->status)) {
            pulses.exits.push_back({.program = entry.program.file,
                                    .path = std::move(entry.program.path),
                                    .pid = life.pid,
                                    .status = exit->status,
                                    .lasted = std::chrono::duration<double>{exit->lasted}.count()});
        }
    }
}

void LifeBook::learn(const model::ProcessSighting& process) {
    if (process.info) {
        entries_.try_emplace(process.pid,
                             Entry{.program = {.file = process.program, .path = process.info->exe},
                                   .parent_pid = process.parent_pid,
                                   .is_copy = false});
    }
}

} // namespace procpolis::sources
