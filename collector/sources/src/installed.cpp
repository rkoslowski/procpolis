#include <procpolis/sources/installed.hpp>

#include <procpolis/sources/containers.hpp>
#include <procpolis/sources/fact_parsers.hpp>
#include <procpolis/sources/flatpak.hpp>

#include "container_facts.hpp"
#include "fs_ops.hpp"
#include "text.hpp"

#include <fcntl.h>
#include <sys/stat.h>

#include <algorithm>
#include <condition_variable>
#include <format>
#include <functional>
#include <mutex>
#include <optional>
#include <set>
#include <tuple>
#include <utility>

namespace procpolis::sources {

namespace {

using proto::FactUnit;

constexpr std::size_t kMaxInstalled = 1024; // per folder
/// 32 bytes each. The largest installation that was measured has 530,000.
constexpr std::size_t kMaxFound = 2'000'000;
constexpr std::string_view kUserFlatpak = "/.local/share/flatpak";
constexpr std::string_view kUserContainers = "/.local/share/containers/storage";

/// Opens a folder if it belongs to `owner`, and is no symlink to somebody else's.
common::Result<common::UniqueFd> open_owned(const SystemRoot& root, const std::string& path,
                                            std::uint32_t owner) {
    return root.open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
        .and_then([&](common::UniqueFd fd) -> common::Result<common::UniqueFd> {
            struct stat info{};
            if (::fstat(fd.get(), &info) != 0) {
                return common::fail_errno();
            }
            if (std::cmp_not_equal(info.st_uid, owner)) {
                return std::unexpected{std::make_error_code(std::errc::operation_not_permitted)};
            }
            return fd;
        });
}

struct Walked {
    std::vector<Found> files;
    /// Folders that could not be entered or were too many.
    std::size_t unreadable{};
};

/// Looks at everything below `base`, without leaving it: open_directory() follows no symlink and
/// enters no other filesystem. `part_of` says for each folder to which part its contents belong,
/// from its path and the part that it lies in.
template <typename PartOf>
std::optional<Walked> walk(int base, PartOf part_of, const std::stop_token& stop) {
    constexpr std::uint64_t kBlock = 512; // the unit of st_blocks, whatever the filesystem has
    struct Folder {
        std::string path;
        std::size_t part{};
    };
    Walked walked;
    std::vector<Folder> folders{{.path = "", .part = part_of(std::string_view{}, std::size_t{0})}};
    while (!folders.empty()) {
        if (stop.stop_requested()) {
            return std::nullopt;
        }
        const Folder folder = std::move(folders.back());
        folders.pop_back();
        const auto fd = open_directory(base, folder.path);
        const auto names = fd ? read_names(fd->get()) : std::unexpected{fd.error()};
        if (!names) {
            walked.unreadable += is_gone(names.error()) ? 0U : 1U;
            continue;
        }
        for (const std::string& name : *names) {
            struct stat info{};
            if (::fstatat(fd->get(), name.c_str(), &info, AT_SYMLINK_NOFOLLOW) != 0) {
                continue; // gone, or the folder as a whole is closed, which read_names() saw
            }
            if (walked.files.size() >= kMaxFound) {
                walked.unreadable += folders.size() + 1;
                return walked;
            }
            std::size_t part = folder.part;
            if (S_ISDIR(info.st_mode)) {
                auto path = folder.path.empty() ? name : std::format("{}/{}", folder.path, name);
                part = part_of(std::string_view{path}, folder.part);
                folders.push_back({.path = std::move(path), .part = part});
            }
            walked.files.push_back({.device = info.st_dev,
                                    .inode = info.st_ino,
                                    .bytes = static_cast<std::uint64_t>(info.st_blocks) * kBlock,
                                    .part = part});
        }
    }
    return walked;
}

/// The same app can be installed for the system and by several users.
std::string item_of(const SoftwareFolder& folder, std::string_view name) {
    return folder.owner == 0 ? std::string{name} : std::format("{}:{}", folder.owner, name);
}

void add_share(FactList& facts, const std::string& item, const DiskShare& share) {
    facts.number(item, "disk space", static_cast<double>(share.all), FactUnit::Bytes);
    facts.number(item, "only this", static_cast<double>(share.alone), FactUnit::Bytes);
}

proto::Facts group_of(std::string_view name, FactList facts) {
    const auto now = std::chrono::steady_clock::now().time_since_epoch();
    return {.name = std::string{name},
            .read_ns = static_cast<std::uint64_t>(
                std::chrono::duration_cast<std::chrono::nanoseconds>(now).count()),
            .entries = std::move(facts).take()};
}

} // namespace

struct InstalledSoftware::Lists {
    FactList apps;
    FactList images;
    FactList folders;
};

DiskShares share_out(std::vector<Found> files, std::size_t parts) {
    DiskShares shares{.parts = std::vector<DiskShare>(parts), .total = 0};
    const auto same = [](const Found& a, const Found& b) {
        return a.inode == b.inode && a.device == b.device;
    };
    // Sorting brings the names of a file together. A hash table would need more memory than the
    // list itself, and this runs once in a while.
    std::ranges::sort(files, {}, [](const Found& file) {
        return std::tuple{file.device, file.inode, file.part};
    });
    for (auto file = files.begin(); file != files.end();) {
        const auto end =
            std::find_if_not(file, files.end(), [&](const Found& f) { return same(f, *file); });
        const std::uint64_t bytes = file->bytes;
        shares.total += bytes;
        std::size_t users = 0;
        std::size_t user = 0;
        while (file != end) {
            const std::size_t part = file->part;
            file = std::find_if(file, end, [&](const Found& f) { return f.part != part; });
            // The store comes last. There, only files that nobody else uses count.
            if (part < parts && (part + 1 < parts || users == 0)) {
                shares.parts[part].all += bytes;
                user = part;
                ++users;
            }
        }
        if (users == 1) {
            shares.parts[user].alone += bytes;
        }
    }
    return shares;
}

std::vector<SoftwareFolder> software_folders(const SystemRoot& root) {
    using Kind = SoftwareFolder::Kind;
    std::vector<SoftwareFolder> folders{
        {.kind = Kind::Flatpak, .path = "var/lib/flatpak", .owner = 0},
        {.kind = Kind::Containers, .path = "var/lib/containers/storage", .owner = 0}};
    constexpr double kFirstPerson = 1000;
    constexpr double kLastPerson = 60'000;
    std::set<std::string, std::less<>> homes;
    const auto users = root.read("etc/passwd").value_or("");
    each_line(users, [&](std::string_view line) {
        take_until(line, ":"); // the name
        take_until(line, ":"); // the password, which is an x nowadays
        const auto uid = to_number(take_until(line, ":"));
        take_until(line, ":"); // the group
        take_until(line, ":"); // the name of the person
        const auto home = take_until(line, ":");
        if (!uid || *uid < kFirstPerson || *uid > kLastPerson || home.size() < 2 ||
            !home.starts_with('/') || !homes.emplace(home).second) {
            return;
        }
        const auto owner = static_cast<std::uint32_t>(*uid);
        const std::string below{home.substr(1)};
        folders.push_back(
            {.kind = Kind::Flatpak, .path = below + std::string{kUserFlatpak}, .owner = owner});
        folders.push_back({.kind = Kind::Containers,
                           .path = below + std::string{kUserContainers},
                           .owner = owner});
    });
    return folders;
}

void InstalledSoftware::read_flatpak(const SystemRoot& root, const SoftwareFolder& folder,
                                     Lists& lists) {
    struct Installed {
        std::string ref;
        std::string kind;
        std::string extends;
        bool is_runtime{};
        std::optional<FlatpakInfo> info;
        Deployment deployment;
        std::vector<std::string> add_ons;
    };
    const auto opened = open_owned(root, folder.path, folder.owner);
    if (!opened) {
        return;
    }
    std::map<std::string, Installed, std::less<>> all; // by ref
    std::string state;                                 // changes with every change here
    struct stat changed{};
    if (::fstatat(opened->get(), ".changed", &changed, AT_SYMLINK_NOFOLLOW) == 0) {
        state = std::format("{}.{}", changed.st_mtim.tv_sec, changed.st_mtim.tv_nsec);
    }
    for (const std::string_view kind : {"app", "runtime"}) {
        for (const auto& id : root.folders(std::format("{}/{}", folder.path, kind))) {
            for (const auto& arch : root.folders(std::format("{}/{}/{}", folder.path, kind, id))) {
                const auto place = std::format("{}/{}/{}", kind, id, arch);
                for (const auto& branch : root.folders(std::format("{}/{}", folder.path, place))) {
                    const auto ref = std::format("{}/{}", place, branch);
                    const auto active = std::format("{}/{}/active", folder.path, ref);
                    const auto metadata =
                        root.read_owned(active + "/metadata", folder.owner, kMaxFlatpakInfo);
                    if (!metadata || all.size() >= kMaxInstalled || !is_flatpak_name(id)) {
                        continue;
                    }
                    const auto commit = root.final_name(active);
                    state += std::format("\n{} {}", ref, commit);
                    all.emplace(ref, Installed{.ref = ref,
                                               .kind = std::string{kind},
                                               .extends = extended_ref(*metadata),
                                               .is_runtime = is_runtime(*metadata),
                                               .info = parse_flatpak_info(*metadata),
                                               .deployment = parse_deployment(
                                                   root.read_owned(active + "/deploy", folder.owner,
                                                                   kMaxFlatpakInfo)
                                                       .value_or("")),
                                               .add_ons = {}});
                }
            }
        }
    }
    // An add-on, such as the translations of an app, belongs to what it extends. That can be an
    // add-on itself. One whose app is gone stands alone.
    FlatpakToCount to_count{.folder = folder, .state = state, .part_of = {}, .parts = 0};
    std::vector<Installed*> parts;
    for (auto& [ref, one] : all) {
        if (!all.contains(one.extends)) {
            to_count.part_of.emplace(ref, parts.size());
            parts.push_back(&one);
        }
    }
    for (auto& [ref, one] : all) {
        constexpr int kMostSteps = 4;
        std::string_view above = one.extends;
        for (int step = 0; step < kMostSteps && all.contains(above); ++step) {
            if (const auto part = to_count.part_of.find(above); part != to_count.part_of.end()) {
                const auto index = part->second;
                parts[index]->add_ons.push_back(ref.substr(ref.find('/') + 1));
                to_count.part_of.emplace(ref, index);
                break;
            }
            above = all.find(above)->second.extends;
        }
    }
    to_count.parts = parts.size() + 1; // and the repository, with everything else

    const auto known = flatpaks_.find(folder.path);
    const bool counted = known != flatpaks_.end() && known->second.state == state;
    for (std::size_t i = 0; i < parts.size(); ++i) {
        const Installed& one = *parts[i];
        const auto item = item_of(folder, one.ref);
        std::string_view rest = one.ref;
        take_until(rest, "/");
        const auto id = take_until(rest, "/");
        take_until(rest, "/"); // the architecture
        auto& facts = lists.apps;
        facts.text(item, "id", id);
        facts.text(item, "kind", one.kind == "app" ? "app" : one.is_runtime ? "runtime" : "add-on");
        facts.text(item, "made for", one.extends);
        facts.text(item, "name", one.deployment.name);
        facts.text(item, "version", one.deployment.version);
        facts.text(item, "branch", rest);
        facts.text(item, "from", one.deployment.origin);
        facts.number(item, "user", folder.owner);
        facts.text(item, "add-ons", joined(one.add_ons));
        if (one.info && one.kind == "app") {
            facts.text(item, "runtime", one.info->runtime);
            add_permissions(item, *one.info, facts);
        }
        if (counted) {
            add_share(facts, item, known->second.shares.parts[i]);
        }
    }
    const std::string shown = '/' + folder.path;
    lists.folders.text(shown, "kind", "Flatpak");
    lists.folders.number(shown, "user", folder.owner);
    if (counted) {
        const auto& [_, shares, unreadable] = known->second;
        lists.folders.number(shown, "disk space", static_cast<double>(shares.total),
                             FactUnit::Bytes);
        lists.folders.number(shown, "in no app", static_cast<double>(shares.parts.back().alone),
                             FactUnit::Bytes);
        if (unreadable > 0) {
            lists.folders.number(shown, "folders not counted", static_cast<double>(unreadable));
        }
    } else {
        flatpaks_to_count_.push_back(std::move(to_count));
    }
}

void InstalledSoftware::read_images(const SystemRoot& root, const SoftwareFolder& folder,
                                    Lists& lists) {
    const std::string shown = '/' + folder.path;
    if (!open_owned(root, folder.path, folder.owner)) {
        return;
    }
    // shortcut: only the overlay driver, which is Podman's default; with another one, the images
    // are missing. When someone has one, take the name from storage.conf.
    const auto read = [&](std::string_view file, std::size_t limit) {
        return root.read_owned(std::format("{}/{}", folder.path, file), folder.owner, limit);
    };
    const auto text = read("overlay-images/images.json", kMaxImageFile);
    if (!text) {
        if (is_permission_error(text.error())) {
            lists.folders.text(shown, "kind", "container images");
            lists.folders.number(shown, "user", folder.owner);
            lists.folders.text(shown, "readable", "no");
        }
        return;
    }
    const auto images = parse_images(*text);
    const auto layers =
        parse_layers(read("overlay-layers/layers.json", kMaxLayerFile).value_or(""));
    const auto containers = parse_container_images(
        read("overlay-containers/containers.json", kMaxContainerFile).value_or(""));

    std::map<std::string, std::size_t, std::less<>> users; // how many images have a layer
    std::vector<std::vector<std::string>> chains;
    for (const Image& image : images) {
        chains.push_back(layer_chain(layers, image.layer));
        for (const std::string& layer : chains.back()) {
            ++users[layer];
        }
    }
    const auto path_of = [&](const std::string& layer) {
        return std::format("{}/overlay/{}", folder.path, layer);
    };
    std::uint64_t total = 0;
    std::size_t unreadable = 0;
    bool complete = true;
    for (const auto& [layer, _] : users) {
        if (const auto known = layers_.find(path_of(layer)); known != layers_.end()) {
            total += known->second.bytes;
            unreadable += known->second.unreadable;
        } else {
            complete = false;
            layers_to_count_.push_back({.path = path_of(layer), .owner = folder.owner});
        }
    }
    for (std::size_t i = 0; i < images.size(); ++i) {
        const Image& image = images[i];
        const auto item = item_of(folder, image.id);
        lists.images.text(item, "id", image.id);
        lists.images.text(item, "names", joined(image.names));
        lists.images.number(item, "user", folder.owner);
        lists.images.number(item, "layers", static_cast<double>(chains[i].size()));
        std::vector<std::string> made;
        for (const ContainerImage& container : containers) {
            if (container.image_id == image.id) {
                made.push_back(container.name);
            }
        }
        lists.images.text(item, "containers", joined(made));
        DiskShare share;
        bool counted = true;
        for (const std::string& layer : chains[i]) {
            const auto known = layers_.find(path_of(layer));
            if (known == layers_.end()) {
                counted = false;
                break;
            }
            share.all += known->second.bytes;
            share.alone += users[layer] == 1 ? known->second.bytes : 0;
        }
        if (counted) {
            add_share(lists.images, item, share);
        }
    }
    lists.folders.text(shown, "kind", "container images");
    lists.folders.number(shown, "user", folder.owner);
    if (complete) {
        lists.folders.number(shown, "disk space", static_cast<double>(total), FactUnit::Bytes);
        if (unreadable > 0) {
            lists.folders.number(shown, "folders not counted", static_cast<double>(unreadable));
        }
    }
}

std::vector<proto::Facts> InstalledSoftware::read(const SystemRoot& root) {
    flatpaks_to_count_.clear();
    layers_to_count_.clear();
    Lists lists;
    for (const SoftwareFolder& folder : software_folders(root)) {
        if (folder.kind == SoftwareFolder::Kind::Flatpak) {
            read_flatpak(root, folder, lists);
        } else {
            read_images(root, folder, lists);
        }
    }
    std::vector<proto::Facts> groups;
    groups.push_back(group_of("installed apps", std::move(lists.apps)));
    groups.push_back(group_of("container images", std::move(lists.images)));
    groups.push_back(group_of("software folders", std::move(lists.folders)));
    return groups;
}

bool InstalledSoftware::count(const SystemRoot& root, const std::stop_token& stop) {
    if (flatpaks_to_count_.empty() && layers_to_count_.empty()) {
        return false;
    }
    for (const FlatpakToCount& next : flatpaks_to_count_) {
        const auto base = open_owned(root, next.folder.path, next.folder.owner);
        if (!base) {
            continue; // gone since read()
        }
        const std::size_t rest = next.parts - 1;
        auto walked = walk(
            base->get(),
            [&](std::string_view path, std::size_t outer) {
                if (path.empty()) {
                    return rest;
                }
                const auto part = next.part_of.find(path);
                return part == next.part_of.end() ? outer : part->second;
            },
            stop);
        if (!walked) {
            return false;
        }
        flatpaks_.insert_or_assign(
            next.folder.path, Counted{.state = next.state,
                                      .shares = share_out(std::move(walked->files), next.parts),
                                      .unreadable = walked->unreadable});
    }
    for (const LayerToCount& next : layers_to_count_) {
        const auto base = open_owned(root, next.path, next.owner);
        // One that can't be opened counts as nothing, but not as counted.
        Layer layer{.bytes = 0, .unreadable = 1};
        if (base) {
            auto walked = walk(base->get(), [](auto, auto) { return std::size_t{0}; }, stop);
            if (!walked) {
                return false;
            }
            layer = {.bytes = share_out(std::move(walked->files), 1).total,
                     .unreadable = walked->unreadable};
        }
        layers_.insert_or_assign(next.path, layer);
    }
    return true;
}

void follow_installed(const SystemRoot& root, InstalledSoftware& software,
                      std::chrono::milliseconds interval,
                      const std::function<void(model::Batch)>& sink, const std::stop_token& stop) {
    using Clock = std::chrono::steady_clock;
    constexpr int kRest = 20;
    std::mutex mutex;
    std::condition_variable_any wake; // see repeat.hpp
    const auto send = [&] {
        model::Batch batch;
        batch.facts = software.read(root);
        sink(std::move(batch));
    };
    while (!stop.stop_requested()) {
        send();
        const auto start = Clock::now();
        if (software.count(root, stop)) {
            send();
        }
        const auto end = Clock::now();
        const auto next = end + std::max<Clock::duration>(interval, (end - start) * kRest);
        std::unique_lock lock{mutex};
        wake.wait_until(lock, stop, next, [] { return false; });
    }
}

} // namespace procpolis::sources
