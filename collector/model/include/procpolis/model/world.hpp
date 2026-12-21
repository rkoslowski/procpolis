#pragma once

#include <procpolis/model/observation.hpp>

#include <boost/container/flat_set.hpp>
#include <boost/unordered/unordered_flat_map.hpp>
#include <boost/unordered/unordered_flat_set.hpp>

#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace procpolis::model {

/// The world model: which entities exist right now, under stable IDs (ADR 0003).
///
/// It is built like a filesystem. Entities are inodes; names are separate and point to them. An
/// entity stands where its first name is, and disappears with its last one. Renames and hard links
/// need no special treatment that way: a rename is one more name, and one less.
///
/// Not thread-safe on purpose. One thread owns it, so it needs no locks (ADR 0005).
class World {
public:
    /// More than this many starts and ends between two frames are only counted.
    static constexpr std::size_t kMaxPulses = 1000;
    /// The same for signals, which anybody can send as many of as they like.
    static constexpr std::size_t kMaxSignals = 200;
    /// And for files that are read or written.
    static constexpr std::size_t kMaxAccesses = 1000;

    /// Applies observations. Those about a directory the model doesn't know are ignored, because
    /// the directory vanished in the meantime.
    void apply(Batch batch);

    [[nodiscard]] std::size_t size() const noexcept { return row_by_key_.size(); }

    /// Everything. The names point into the model, so the result is valid only until the next
    /// change. Parents don't necessarily come before their children.
    [[nodiscard]] proto::Snapshot snapshot() const;

    [[nodiscard]] bool has_changes() const noexcept {
        return !dirty_.empty() || !deleted_.empty() || coverage_changed_ || mounts_changed_ ||
               !dirty_facts_.empty() || usage_changed_ || processes_changed_ ||
               !happened_.empty() || !dirty_sockets_.empty() || !closed_.empty();
    }

    /// Everything that changed since the last call. The names point into the model, as above.
    [[nodiscard]] proto::Delta take_delta();

private:
    using Row = std::uint32_t;
    static constexpr Row kNoRow = ~Row{0};

    /// A name, and the directory it is in. Roots have no directory.
    struct Place {
        Row dir{kNoRow};
        std::string name;

        bool operator==(const Place&) const = default;
    };
    using Children = boost::unordered_flat_map<std::string, Row>;

    // An array of structs, not a struct of arrays: every operation here reads or writes most
    // fields of one entity, and only the wire format benefits from columns.
    struct Entity {
        std::uint32_t id{}; ///< 0 marks a free row.
        FileKey key;
        proto::FsMeta meta;
        /// The names of this inode. The first one decides where it stands.
        std::vector<Place> places;
        /// Only for directories.
        std::unique_ptr<Children> children;
        bool dirty{false};
        /// Clients have heard of this entity, so they must hear about its end.
        bool announced{false};
    };

    struct Process {
        /// The IDs of others in it are what clients were told last. links_of() knows better.
        proto::ProcessEntity entity;
        std::uint32_t parent_pid{};
        std::optional<FileKey> program;
        std::uint32_t tracer_pid{};
        std::vector<FileKey> libraries;
        /// Nothing until it was in a complete pass.
        std::optional<proto::Usage> usage;
        bool dirty{false};
        bool usage_dirty{false};
        std::optional<proto::ProcessActivity> activity;
        bool activity_dirty{false};
        bool announced{false};
        /// It was in the latest pass.
        bool seen{false};
    };
    struct Links {
        std::uint32_t parent{};
        std::uint32_t program{};
        std::uint32_t tracer{};
    };

    void apply(Listing listing);
    void apply(proto::Facts facts);
    void apply(Pulses pulses);
    void apply(ProcessPass pass);
    /// All sockets there are: those missing are closed.
    void apply(std::vector<proto::SocketInfo> sockets);
    /// What was known about a process that has ended or changed its PID's owner.
    void end(const Process& process);
    /// The entities that a process refers to right now. Looked up each time instead of kept up to
    /// date: for some hundred processes that takes microseconds, and it can't become stale when a
    /// file is replaced or a parent ends.
    [[nodiscard]] Links links_of(const Process& process) const;
    void take_processes(proto::Delta& delta);
    /// The IDs of a process's libraries. Unlike links_of() too much to look up every time: 300
    /// processes have 20,000. So their IDs are kept, until a file among `library_keys_` comes or
    /// goes.
    [[nodiscard]] std::vector<std::uint32_t> libraries_of(const Process& process) const;
    /// Has to hear about every file that comes or goes.
    void notice(const FileKey& key) { libraries_stale_ |= library_keys_.contains(key); }
    [[nodiscard]] std::uint32_t next_id();
    /// Makes `place` refer to the inode in `entry`, whatever it referred to before.
    void link(Place place, const FileKey& key, const proto::FsMeta& meta);
    void unlink(Row dir, const std::string& name);
    Row find_or_add(const FileKey& key, const proto::FsMeta& meta);
    void set_meta(Row row, proto::FsMeta meta);
    void drop_place(Row row, const Place& place);
    /// Deletes every entity that lost its last name, with everything inside it.
    void delete_orphans();
    void mark_dirty(Row row);
    [[nodiscard]] proto::FsEntity describe(const Entity& entity) const;

    std::vector<Entity> entities_;
    std::vector<Row> free_rows_;
    boost::unordered_flat_map<FileKey, Row> row_by_key_;
    std::uint32_t last_id_{0};

    std::vector<Row> orphans_;
    std::vector<Row> dirty_;
    std::vector<std::uint32_t> deleted_;
    proto::Coverage coverage_;
    bool coverage_changed_{false};
    // Kept as a whole, not as entities: it is small, changes rarely, and the kernel never says
    // which mount changed.
    std::vector<proto::MountEntry> mounts_;
    bool mounts_changed_{false};
    std::vector<proto::Facts> facts_;
    /// Names of those that changed.
    boost::container::flat_set<std::string> dirty_facts_;

    boost::unordered_flat_map<std::uint32_t, Process> process_by_pid_;
    std::vector<std::uint32_t> ended_;
    /// What any process has loaded, whether or not it is among the entities.
    boost::unordered_flat_set<FileKey> library_keys_;
    bool libraries_stale_{false};
    /// When the latest pass began. Nothing before the first one.
    std::optional<std::uint64_t> usage_ns_;
    bool usage_changed_{false};
    /// Something is different that only a partial pass noticed.
    bool processes_changed_{false};
    proto::Happened happened_;

    struct Socket {
        proto::SocketInfo info;
        bool announced{false};
    };
    /// Inodes of sockets are unique while they exist, and come from a counter that only wraps after
    /// four billion. The model checks the kind all the same.
    boost::unordered_flat_map<std::uint64_t, Socket> socket_by_inode_;
    /// Inodes of those that are new or different. A set, because two passes can come in one tick.
    boost::container::flat_set<std::uint64_t> dirty_sockets_;
    std::vector<std::uint32_t> closed_;
};

} // namespace procpolis::model
