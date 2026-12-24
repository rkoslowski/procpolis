#pragma once

#include <procpolis/common/result.hpp>
#include <procpolis/common/unique_fd.hpp>
#include <procpolis/model/observation.hpp>

#include <boost/asio/awaitable.hpp>
#include <boost/unordered/unordered_flat_map.hpp>
#include <boost/unordered/unordered_flat_set.hpp>
#include <boost/unordered/unordered_node_map.hpp>

#include <cstddef>
#include <cstdint>
#include <expected>
#include <filesystem>
#include <functional>
#include <optional>
#include <set>
#include <span>
#include <stop_token>
#include <string>
#include <utility>
#include <vector>

namespace procpolis::sources {

/// A directory tree the user asked to see.
struct FsRoot {
    common::UniqueFd fd;
    /// The mount the root lives on. The scan stays on it.
    std::uint64_t mount_id{};
    /// Nothing can change on a read-only mount, so it needs no watches.
    bool read_only{};
    model::Entry entry;
};

/// Opens the roots. Symlinks in the given paths are resolved once, here. A root inside another
/// root is refused: its directories would belong to two places. Returns a message for the user.
[[nodiscard]] std::expected<std::vector<FsRoot>, std::string>
open_roots(std::span<const std::filesystem::path> paths);

using FileKeys = boost::unordered_flat_set<model::FileKey>;

/// Which file or directory a path leads to at the moment.
[[nodiscard]] common::Result<model::FileKey> key_of_file(const std::filesystem::path& path);

struct ScanStats {
    std::size_t directories{};
    /// Directories that need more permissions than we have.
    std::size_t unreadable{};
    /// Directories that failed with another error, such as an I/O error.
    std::size_t failed{};
};

/// Reads directory trees and follows their changes (ADR 0013).
///
/// Events are hints, statx is the truth: an inotify event only says which name to look at again.
/// Everything runs on one thread, so there are no locks.
class FsSource {
public:
    using Sink = std::function<void(model::Batch)>;

    /// Treats what is in `excluded` as if it didn't exist. That is for our own recordings: each
    /// change in them would be recorded, which changes them again.
    /// Throws std::system_error if the kernel refuses an inotify instance.
    FsSource(std::vector<FsRoot> roots, Sink sink, FileKeys excluded = {});

    /// Reads all roots and starts watching them. Blocks until done, or until `stop` is requested.
    /// Also recovers from lost events: directories that are watched already stay watched.
    ScanStats scan(const std::stop_token& stop);

    /// Follows changes until the io_context stops. Call scan() first, and keep the object alive.
    boost::asio::awaitable<void> follow();

private:
    /// A directory that is followed. The open descriptor stands for the directory itself, so a
    /// rename anywhere above it can't make us look in the wrong place.
    struct Watched {
        common::UniqueFd fd;
        int wd{-1};
        std::size_t root{};
        /// Where it is now. A root has the default key as its parent.
        model::FileKey parent;
        std::string name;
        boost::unordered_flat_map<std::string, model::FileKey> subdirectories;
    };

    /// A directory to read: `name` in `parent` or, if that isn't watched, `path` below the open
    /// directory `base`.
    struct Pending {
        int base{-1};
        std::string path;
        std::size_t root{};
        model::FileKey key;
        model::FileKey parent;
        std::string name;
    };

    /// Names to look at again: watch descriptor and name. Empty means the directory itself.
    using Hints = std::set<std::pair<int, std::string>>;

    enum class Depth : std::uint8_t { Everything, OnlyNew };

    /// Reads directories level by level. Passes `batch` on whenever it has grown large.
    void visit(std::vector<Pending> level, Depth depth, model::Batch& batch, ScanStats& stats);
    void visit_one(const Pending& dir, Depth depth, model::Batch& batch, ScanStats& stats,
                   std::vector<Pending>& next);
    /// Starts to follow a directory and takes `fd` over, or updates where a known one is.
    Watched* watch(const Pending& dir, common::UniqueFd& fd);
    void replace_subdirectories(Watched& dir,
                                boost::unordered_flat_map<std::string, model::FileKey> current);
    /// Stops following directories that were deleted or moved out of sight.
    void drop_detached();
    void drop(const model::FileKey& key);

    /// Collects hints from the descriptor. Returns false if the kernel lost events.
    bool read_events(Hints& hints);
    void look_again(const Hints& hints);
    void report_coverage(model::Batch& batch, bool scanning);

    std::vector<FsRoot> roots_;
    Sink sink_;
    std::stop_token stop_;
    FileKeys excluded_;
    common::UniqueFd inotify_;
    std::size_t max_watched_;
    // A node map: references to its elements survive insertions.
    boost::unordered_node_map<model::FileKey, Watched> watched_;
    boost::unordered_flat_map<int, model::FileKey> key_by_wd_;
    FileKeys unwatched_;
    /// Directories that lost the name they were known by. They may have got another one.
    std::vector<model::FileKey> detached_;
    proto::Coverage coverage_;
};

} // namespace procpolis::sources
