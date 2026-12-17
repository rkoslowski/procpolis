#include "lock_facts.hpp"

#include "fs_ops.hpp"
#include "text.hpp"

#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <array>
#include <climits>
#include <cstddef>
#include <cstdint>
#include <format>
#include <map>
#include <string>
#include <string_view>

namespace procpolis::sources {

namespace {

/// Every user may lock files, as many as they have. A desktop has about 70 locks.
constexpr std::size_t kMostLocks = 1000;

/// The paths of the files that a process has open, by inode number. The kernel says only that
/// number for a lock, and the number of the filesystem, which differs from what stat() says on
/// btrfs. Whoever holds a lock has the file open, so among these few, the inode is enough.
using OpenFiles = std::map<std::uint64_t, std::string>;

OpenFiles open_files_of(const SystemRoot& root, std::uint32_t pid) {
    OpenFiles files;
    const auto folder = root.open(std::format("proc/{}/fd", pid), O_RDONLY | O_DIRECTORY);
    if (!folder) {
        return files;
    }
    std::array<char, PATH_MAX> target{};
    for (const auto& name : read_names(folder->get()).value_or(std::vector<std::string>{})) {
        struct stat file{};
        if (::fstatat(folder->get(), name.c_str(), &file, AT_NO_AUTOMOUNT) != 0 ||
            (!S_ISREG(file.st_mode) && !S_ISDIR(file.st_mode))) {
            continue;
        }
        const ssize_t size =
            ::readlinkat(folder->get(), name.c_str(), target.data(), target.size());
        if (size > 0) {
            files.emplace(file.st_ino, std::string{target.data(), static_cast<std::size_t>(size)});
        }
    }
    return files;
}

struct Holders {
    std::string kind;
    std::string writing;
    std::string reading;
    std::string waiting;
};

} // namespace

void read_file_locks(const SystemRoot& root, FactList& facts) {
    std::map<std::uint32_t, OpenFiles> files_by_pid;
    std::map<std::string, Holders> locked;
    std::size_t count = 0;
    each_line(root.read("proc/locks").value_or(""), [&](std::string_view line) {
        const auto lock = parse_lock(line);
        if (!lock || ++count > kMostLocks) {
            return;
        }
        std::string path;
        if (lock->pid) {
            auto files = files_by_pid.find(*lock->pid);
            if (files == files_by_pid.end()) {
                files = files_by_pid.emplace(*lock->pid, open_files_of(root, *lock->pid)).first;
            }
            if (const auto file = files->second.find(lock->inode); file != files->second.end()) {
                path = file->second;
            }
        }
        if (path.empty()) { // hidden from us, or nobody says who holds it
            path = std::format("inode {} on {}", lock->inode, lock->device);
        }
        Holders& holders = locked[path];
        holders.kind = lock->kind;
        if (lock->pid) {
            std::string& list = lock->waits    ? holders.waiting
                                : lock->writes ? holders.writing
                                               : holders.reading;
            const auto pid = std::to_string(*lock->pid);
            // A database locks many parts of one file.
            if (!(" " + list + ",").contains(" " + pid + ",")) {
                list += (list.empty() ? "" : ", ") + pid;
            }
        }
    });
    for (const auto& [path, holders] : locked) {
        facts.text(path, "kind", holders.kind);
        facts.text(path, "locked for writing by", holders.writing);
        facts.text(path, "locked for reading by", holders.reading);
        facts.text(path, "waiting", holders.waiting);
    }
}

} // namespace procpolis::sources
