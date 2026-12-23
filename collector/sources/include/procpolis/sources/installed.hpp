#pragma once

#include <procpolis/model/observation.hpp>
#include <procpolis/proto/messages.hpp>
#include <procpolis/sources/system_root.hpp>

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <span>
#include <stop_token>
#include <string>
#include <string_view>
#include <vector>

// What Flatpak and Podman keep on the disk, as one item per app, runtime and image instead of half
// a million files (ADR 0034). Only totals leave this module, never the name of a file.

namespace procpolis::sources {

/// A file or folder that was found in `part`. The same file is found again under each of its names.
struct Found {
    std::uint64_t device{};
    std::uint64_t inode{};
    std::uint64_t bytes{};
    std::size_t part{};
};

/// The disk space of one part.
struct DiskShare {
    /// Everything it uses, each file once.
    std::uint64_t all{};
    /// What no other part uses.
    std::uint64_t alone{};

    bool operator==(const DiskShare&) const = default;
};

/// Who uses how much, when files belong to several parts (hard links).
struct DiskShares {
    /// One per part. Another name in the last part, the store that all others share their files
    /// with, doesn't count: a file is still used by one part alone if the store has it too. The
    /// last part has what is in no other.
    std::vector<DiskShare> parts;
    /// Every file once.
    std::uint64_t total{};
};
[[nodiscard]] DiskShares share_out(std::vector<Found> files, std::size_t parts);

/// A folder in which Flatpak or Podman keeps what is installed.
struct SoftwareFolder {
    enum class Kind : std::uint8_t { Flatpak, Containers };
    Kind kind{};
    /// Relative to the root directory.
    std::string path;
    /// Whose it is. Nothing in it that belongs to somebody else is read.
    std::uint32_t owner{};
};
/// Those of the system, and those in the home of everyone in /etc/passwd who can log in. Not all
/// of them exist.
[[nodiscard]] std::vector<SoftwareFolder> software_folders(const SystemRoot& root);

/// Reads the groups "installed apps", "container images" and "software folders", and remembers
/// what it has counted: an image's layer never changes, and Flatpak's files only when something is
/// installed or removed.
class InstalledSoftware {
public:
    /// What is there now. Sizes are left out where they have to be counted first.
    [[nodiscard]] std::vector<proto::Facts> read(const SystemRoot& root);

    /// Counts what the last read() left out. Takes seconds. False if there was nothing to count,
    /// or `stop` was requested before the end.
    bool count(const SystemRoot& root, const std::stop_token& stop);

private:
    struct Counted {
        std::string state; ///< what was installed at that time
        DiskShares shares;
        std::size_t unreadable{};
    };
    struct FlatpakToCount {
        SoftwareFolder folder;
        std::string state;
        /// "app/org.example.App/x86_64/stable" and the part it belongs to.
        std::map<std::string, std::size_t, std::less<>> part_of;
        std::size_t parts{};
    };
    struct Layer {
        std::uint64_t bytes{};
        std::size_t unreadable{};
    };
    struct LayerToCount {
        std::string path;
        std::uint32_t owner{};
    };
    struct Lists;

    void read_flatpak(const SystemRoot& root, const SoftwareFolder& folder, Lists& lists);
    void read_images(const SystemRoot& root, const SoftwareFolder& folder, Lists& lists);

    std::map<std::string, Counted, std::less<>> flatpaks_; // by path
    std::map<std::string, Layer, std::less<>> layers_;     // by path
    std::vector<FlatpakToCount> flatpaks_to_count_;
    std::vector<LayerToCount> layers_to_count_;
};

/// Reads now and then again and again, like follow_facts(). After counting for a while, it rests
/// twenty times as long, so that nobody can keep it busy by installing things all the time.
void follow_installed(const SystemRoot& root, InstalledSoftware& software,
                      std::chrono::milliseconds interval,
                      const std::function<void(model::Batch)>& sink, const std::stop_token& stop);

} // namespace procpolis::sources
