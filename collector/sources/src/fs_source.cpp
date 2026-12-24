#include <procpolis/sources/fs_source.hpp>

#include "fs_ops.hpp"

#include <procpolis/sources/inotify.hpp>

#include <boost/asio/posix/stream_descriptor.hpp>
#include <boost/asio/steady_timer.hpp>
#include <boost/asio/this_coro.hpp>
#include <boost/asio/use_awaitable.hpp>

#include <fcntl.h>
#include <sys/inotify.h>
#include <sys/resource.h>
#include <sys/statvfs.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <format>
#include <system_error>

namespace procpolis::sources {

namespace asio = boost::asio;

namespace {

using common::UniqueFd;
using model::FileKey;

/// Entries per batch. Large enough to keep the overhead per entry low, small enough that the city
/// visibly grows during a scan.
constexpr std::size_t kBatchEntries = 2000;

/// A rename arrives as two events. Waiting a moment after the first one lets both land in the same
/// batch, so the file moves instead of vanishing and coming back.
constexpr std::chrono::milliseconds kSettle{5};
/// At most one round of lookups per model tick, however fast a file is written.
constexpr std::chrono::milliseconds kPause{28};

constexpr std::uint32_t kEvents = IN_CREATE | IN_DELETE | IN_MODIFY | IN_ATTRIB | IN_MOVED_FROM |
                                  IN_MOVED_TO | IN_ONLYDIR | IN_EXCL_UNLINK;

/// Descriptors left for everything else: sockets, web files, recordings.
constexpr std::size_t kReservedDescriptors = 256;

std::size_t max_watched_directories() {
    rlimit limit{};
    if (::getrlimit(RLIMIT_NOFILE, &limit) != 0 || limit.rlim_cur <= kReservedDescriptors) {
        return 0;
    }
    return limit.rlim_cur - kReservedDescriptors;
}

bool is_within(const std::filesystem::path& inner, const std::filesystem::path& outer) {
    return std::ranges::mismatch(outer, inner).in1 == outer.end();
}

bool is_directory(const Stat& stat) {
    return stat.meta.kind == proto::EntityKind::Dir;
}

} // namespace

std::expected<std::vector<FsRoot>, std::string>
open_roots(std::span<const std::filesystem::path> paths) {
    std::vector<FsRoot> roots;
    for (const auto& path : paths) {
        const auto failed = [&](const std::error_code& error) {
            return std::unexpected{std::format("{}: {}", path.string(), error.message())};
        };
        std::error_code error;
        const auto resolved = std::filesystem::canonical(path, error);
        if (error) {
            return failed(error);
        }
        for (const FsRoot& other : roots) {
            if (is_within(resolved, other.entry.name) || is_within(other.entry.name, resolved)) {
                return std::unexpected{std::format("{} and {} overlap; give only the outer one",
                                                   other.entry.name, resolved.string())};
            }
        }
        UniqueFd fd{::open(resolved.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC)};
        struct statvfs filesystem{};
        if (!fd || ::fstatvfs(fd.get(), &filesystem) != 0) {
            return failed(common::last_os_error());
        }
        const auto stat = read_stat(fd.get(), "");
        if (!stat) {
            return failed(stat.error());
        }
        // As the scan will open it. If a sandbox forbids that call, the city would just be empty.
        if (const auto again = open_directory(fd.get(), ""); !again) {
            return failed(again.error());
        }
        roots.push_back(
            {.fd = std::move(fd),
             .mount_id = stat->mount_id,
             .read_only = (filesystem.f_flag & ST_RDONLY) != 0,
             .entry = {.name = resolved.string(), .key = stat->key, .meta = stat->meta}});
    }
    return roots;
}

common::Result<FileKey> key_of_file(const std::filesystem::path& path) {
    const UniqueFd fd{::open(path.c_str(), O_PATH | O_CLOEXEC)};
    if (!fd) {
        return common::fail_errno();
    }
    return read_stat(fd.get(), "").transform([](const Stat& stat) { return stat.key; });
}

FsSource::FsSource(std::vector<FsRoot> roots, Sink sink, FileKeys excluded)
    : roots_{std::move(roots)}, sink_{std::move(sink)}, excluded_{std::move(excluded)},
      inotify_{::inotify_init1(IN_NONBLOCK | IN_CLOEXEC)}, max_watched_{max_watched_directories()} {
    if (!inotify_) {
        throw std::system_error{common::last_os_error(), "inotify_init1"};
    }
}

ScanStats FsSource::scan(const std::stop_token& stop) {
    stop_ = stop;
    unwatched_.clear();
    ScanStats stats;
    model::Batch batch;
    report_coverage(batch, true);
    std::vector<Pending> level;
    for (std::size_t i = 0; i < roots_.size(); ++i) {
        FsRoot& root = roots_[i];
        if (const auto stat = read_stat(root.fd.get(), "")) {
            root.entry.meta = stat->meta; // a rescan can come long after open_roots
        }
        batch.roots.push_back(root.entry);
        level.push_back({.base = root.fd.get(),
                         .path = "",
                         .root = i,
                         .key = root.entry.key,
                         .parent = {},
                         .name = root.entry.name});
    }
    visit(std::move(level), Depth::Everything, batch, stats);
    drop_detached();
    report_coverage(batch, false);
    sink_(std::move(batch));
    return stats;
}

void FsSource::visit(std::vector<Pending> level, Depth depth, model::Batch& batch,
                     ScanStats& stats) {
    // Breadth first, level by level: the city fills in from the top.
    std::size_t entries = 0;
    while (!level.empty()) {
        std::vector<Pending> next;
        for (const Pending& dir : level) {
            if (stop_.stop_requested()) {
                return;
            }
            const std::size_t listings = batch.listings.size();
            visit_one(dir, depth, batch, stats, next);
            if (batch.listings.size() > listings) {
                entries += 1 + batch.listings.back().entries.size();
            }
            if (entries >= kBatchEntries) {
                sink_(std::exchange(batch, {}));
                entries = 0;
            }
        }
        level = std::move(next);
    }
}

void FsSource::visit_one(const Pending& dir, Depth depth, model::Batch& batch, ScanStats& stats,
                         std::vector<Pending>& next) {
    const FsRoot& root = roots_[dir.root];
    model::Listing listing;
    listing.dir = dir.key;
    // From the open directory it is in, if that is watched. By the whole path, a rename anywhere
    // above would hide it at this moment, and for good: the event would only name the directory
    // above, which is known. So only its own name can have changed, and the watch on its parent
    // reports that.
    const auto parent = watched_.find(dir.parent);
    auto fd = parent != watched_.end() ? open_directory(parent->second.fd.get(), dir.name)
                                       : open_directory(dir.base, dir.path);
    if (!fd) {
        if (is_permission_error(fd.error())) {
            ++stats.unreadable;
            listing.unreadable = true;
            batch.listings.push_back(std::move(listing));
        } else if (!is_gone(fd.error())) {
            ++stats.failed;
        }
        return;
    }
    const int open_fd = fd->get(); // stays open: either *fd keeps it, or watch() takes it over
    if (const auto self = read_stat(open_fd, ""); !self || self->key != dir.key) {
        return; // Another directory has this name by now. Its parent's watch reports that.
    }
    // Watch first, list second: a change in between is seen twice instead of missed.
    Watched* watched = root.read_only ? nullptr : watch(dir, *fd);
    if (watched != nullptr) {
        // The same for the directory itself, which its parent looked at before this watch existed.
        if (auto self = read_stat(open_fd, "")) {
            listing.meta = self->meta;
        }
    }
    const auto names = read_names(open_fd);
    if (!names) {
        ++stats.failed;
        return;
    }

    ++stats.directories;
    listing.entries.reserve(names->size());
    boost::unordered_flat_map<std::string, FileKey> subdirectories;
    for (const std::string& name : *names) {
        auto stat = read_stat(open_fd, name);
        if (!stat) {
            // A directory with r but without x lists names, yet hides what they are.
            listing.unreadable |= is_permission_error(stat.error());
            continue;
        }
        if (excluded_.contains(stat->key)) {
            continue;
        }
        if (is_directory(*stat)) {
            if (stat->mount_id != root.mount_id) {
                stat->meta.attrs |= proto::FsAttrs::MountPoint;
            } else {
                subdirectories.emplace(name, stat->key);
                const auto known = watched_.find(stat->key);
                if (known != watched_.end()) {
                    // It may have moved here, into a directory that is new itself.
                    known->second.parent = dir.key;
                    known->second.name = name;
                }
                if (depth == Depth::Everything || known == watched_.end()) {
                    next.push_back({.base = dir.base,
                                    .path = dir.path.empty() ? name : dir.path + '/' + name,
                                    .root = dir.root,
                                    .key = stat->key,
                                    .parent = dir.key,
                                    .name = name});
                }
            }
        }
        listing.entries.push_back({.name = name, .key = stat->key, .meta = stat->meta});
    }
    stats.unreadable += listing.unreadable ? 1 : 0;
    batch.listings.push_back(std::move(listing));
    if (watched != nullptr) {
        replace_subdirectories(*watched, std::move(subdirectories));
    }
}

FsSource::Watched* FsSource::watch(const Pending& dir, UniqueFd& fd) {
    const auto [found, added] = watched_.try_emplace(dir.key);
    Watched& watched = found->second;
    if (added) {
        // The path goes through our own descriptor, so the watch is on exactly the directory we
        // opened, whatever its name refers to now.
        const auto path = std::format("/proc/self/fd/{}", fd.get());
        const int wd = watched_.size() > max_watched_
                           ? -1
                           : ::inotify_add_watch(inotify_.get(), path.c_str(), kEvents);
        if (wd < 0) {
            watched_.erase(found);
            unwatched_.insert(dir.key);
            return nullptr;
        }
        watched.wd = wd;
        watched.fd = std::move(fd);
        watched.root = dir.root;
        key_by_wd_.insert_or_assign(wd, dir.key);
        unwatched_.erase(dir.key);
    }
    watched.parent = dir.parent;
    watched.name = dir.name;
    return &watched;
}

void FsSource::replace_subdirectories(Watched& dir,
                                      boost::unordered_flat_map<std::string, FileKey> current) {
    for (const auto& [name, key] : dir.subdirectories) {
        const auto found = current.find(name);
        if (found == current.end() || found->second != key) {
            detached_.push_back(key);
        }
    }
    dir.subdirectories = std::move(current);
}

void FsSource::drop_detached() {
    for (const FileKey& key : std::exchange(detached_, {})) {
        const auto found = watched_.find(key);
        if (found == watched_.end()) {
            continue;
        }
        // A directory that was renamed is listed in its new parent by now.
        const auto parent = watched_.find(found->second.parent);
        if (parent != watched_.end()) {
            const auto& siblings = parent->second.subdirectories;
            const auto self = siblings.find(found->second.name);
            if (self != siblings.end() && self->second == key) {
                continue;
            }
        }
        drop(key);
    }
}

void FsSource::drop(const FileKey& key) {
    std::vector<FileKey> doomed{key};
    while (!doomed.empty()) {
        const FileKey current = doomed.back();
        doomed.pop_back();
        const auto found = watched_.find(current);
        if (found == watched_.end()) {
            continue;
        }
        for (const auto& [name, child] : found->second.subdirectories) {
            const auto inner = watched_.find(child);
            if (inner != watched_.end() && inner->second.parent == current) {
                doomed.push_back(child);
            }
        }
        ::inotify_rm_watch(inotify_.get(), found->second.wd);
        key_by_wd_.erase(found->second.wd);
        watched_.erase(found);
    }
}

asio::awaitable<void> FsSource::follow() {
    const auto executor = co_await asio::this_coro::executor;
    // The stream closes its descriptor, so it gets a duplicate of ours.
    UniqueFd duplicate{::fcntl(inotify_.get(), F_DUPFD_CLOEXEC, 0)};
    if (!duplicate) {
        throw std::system_error{common::last_os_error(), "dup"};
    }
    asio::posix::stream_descriptor stream{executor, duplicate.release()};
    asio::steady_timer timer{executor};
    for (;;) {
        co_await stream.async_wait(asio::posix::stream_descriptor::wait_read, asio::use_awaitable);
        timer.expires_after(kSettle);
        co_await timer.async_wait(asio::use_awaitable);
        Hints hints;
        if (read_events(hints)) {
            look_again(hints);
        } else {
            // The overflow event doesn't say what was lost, so everything is read again.
            scan(stop_);
        }
        timer.expires_after(kPause);
        co_await timer.async_wait(asio::use_awaitable);
    }
}

bool FsSource::read_events(Hints& hints) {
    alignas(inotify_event) std::array<char, std::size_t{64} * 1024> buffer{};
    bool complete = true;
    for (;;) {
        const ssize_t filled = ::read(inotify_.get(), buffer.data(), buffer.size());
        if (filled <= 0) {
            return complete; // EAGAIN: the queue is empty
        }
        const std::span events{buffer.data(), static_cast<std::size_t>(filled)};
        for (const InotifyEvent& event : parse_inotify_events(events)) {
            if ((event.mask & IN_Q_OVERFLOW) != 0) {
                complete = false;
            } else {
                hints.emplace(event.wd, event.name);
            }
        }
    }
}

void FsSource::look_again(const Hints& hints) {
    model::Batch batch;
    std::vector<Pending> unknown;
    FileKeys touched;
    for (const auto& [wd, name] : hints) {
        const auto watch = key_by_wd_.find(wd);
        if (watch == key_by_wd_.end()) {
            continue; // an event from before we stopped following the directory
        }
        const FileKey dir_key = watch->second;
        Watched& dir = watched_.at(dir_key);
        touched.insert(dir_key);
        if (name.empty()) {
            continue;
        }
        auto stat = read_stat(dir.fd.get(), name);
        if (stat && excluded_.contains(stat->key)) {
            stat = std::unexpected{std::make_error_code(std::errc::no_such_file_or_directory)};
        }
        if (!stat && !is_gone(stat.error())) {
            continue;
        }

        const FsRoot& root = roots_[dir.root];
        const bool followed = stat && is_directory(*stat) && stat->mount_id == root.mount_id;
        const auto known = dir.subdirectories.find(name);
        if (known != dir.subdirectories.end() && (!followed || known->second != stat->key)) {
            detached_.push_back(known->second);
            dir.subdirectories.erase(known);
        }
        if (!stat) {
            batch.sightings.push_back(
                {.dir = dir_key, .entry = {.name = name, .key = {}, .meta = {}}, .gone = true});
            continue;
        }
        if (is_directory(*stat) && !followed) {
            stat->meta.attrs |= proto::FsAttrs::MountPoint;
        }
        batch.sightings.push_back(
            {.dir = dir_key, .entry = {.name = name, .key = stat->key, .meta = stat->meta}});
        if (!followed) {
            continue;
        }
        dir.subdirectories.insert_or_assign(name, stat->key);
        if (const auto moved = watched_.find(stat->key); moved != watched_.end()) {
            moved->second.parent = dir_key;
            moved->second.name = name;
        } else {
            unknown.push_back({.base = dir.fd.get(),
                               .path = name,
                               .root = dir.root,
                               .key = stat->key,
                               .parent = dir_key,
                               .name = name});
        }
    }

    ScanStats ignored;
    visit(std::move(unknown), Depth::OnlyNew, batch, ignored);
    drop_detached();

    // A directory's own size and time change with its contents, but no event says so.
    for (const FileKey& key : touched) {
        const auto found = watched_.find(key);
        if (found == watched_.end()) {
            continue;
        }
        const Watched& dir = found->second;
        const auto stat = read_stat(dir.fd.get(), "");
        if (!stat || stat->meta.links == 0) {
            continue; // deleted; its parent's event says so
        }
        model::Entry entry{.name = dir.name, .key = key, .meta = stat->meta};
        if (dir.parent == FileKey{}) {
            batch.roots.push_back(std::move(entry));
        } else {
            batch.sightings.push_back({.dir = dir.parent, .entry = std::move(entry)});
        }
    }
    report_coverage(batch, false);
    sink_(std::move(batch));
}

void FsSource::report_coverage(model::Batch& batch, bool scanning) {
    const proto::Coverage now{.scanning = scanning,
                              .unwatched = static_cast<std::uint32_t>(unwatched_.size())};
    if (now != coverage_) {
        coverage_ = now;
        batch.coverage = now;
    }
}

} // namespace procpolis::sources
