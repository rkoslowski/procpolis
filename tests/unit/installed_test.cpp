#include <procpolis/sources/installed.hpp>

#include "fake_system.hpp"

#include <catch2/catch_test_macros.hpp>

#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <format>
#include <map>
#include <random>
#include <set>
#include <stop_token>
#include <string>
#include <string_view>
#include <tuple>
#include <vector>

using namespace procpolis;
using namespace std::string_literals;

namespace {

/// Software of whoever runs the test: in their home, or for root (as in CI) that of the system.
class FakeSoftware : public test::FakeSystem {
public:
    FakeSoftware() {
        write("etc/passwd", std::format("root:x:0:0:root:/root:/bin/sh\n"
                                        "me:x:{}:{}:Me:/home/me:/bin/sh\n"
                                        "daemon:x:2:2::/sbin:/sbin/nologin\n",
                                        ::getuid(), ::getgid()));
    }

    const std::string flatpak = kIsRoot ? "var/lib/flatpak/" : "home/me/.local/share/flatpak/";
    const std::string storage =
        kIsRoot ? "var/lib/containers/storage/" : "home/me/.local/share/containers/storage/";

    void install(const std::string& ref, std::string_view metadata,
                 const std::string& commit = "c0") const {
        write(flatpak + ref + "/" + commit + "/metadata", metadata);
        std::filesystem::remove(path(flatpak + ref + "/active"));
        link(flatpak + ref + "/active", commit);
    }
    void link_hard(const std::string& from, const std::string& to) const {
        std::filesystem::create_directories(path(to).parent_path());
        std::filesystem::create_hard_link(path(from), path(to));
    }
    /// What the files and folders below a path take, each once.
    [[nodiscard]] double used(const std::vector<std::string>& paths) const {
        std::set<std::uint64_t> seen;
        std::uint64_t bytes = 0;
        const auto add = [&](const std::filesystem::path& file) {
            struct stat info{};
            if (::lstat(file.c_str(), &info) == 0 && seen.insert(info.st_ino).second) {
                bytes += static_cast<std::uint64_t>(info.st_blocks) * 512;
            }
        };
        for (const auto& each : paths) {
            add(path(each));
            if (std::filesystem::is_directory(path(each))) {
                for (const auto& file : std::filesystem::recursive_directory_iterator{path(each)}) {
                    add(file.path());
                }
            }
        }
        return static_cast<double>(bytes);
    }

    /// Of a folder without its contents.
    [[nodiscard]] double own_size(const std::string& folder) const {
        struct stat info{};
        ::lstat(path(folder).c_str(), &info);
        return static_cast<double>(info.st_blocks) * 512;
    }

    static inline const bool kIsRoot = ::getuid() == 0;
    /// What stands before the names of this software.
    static std::string mine() { return kIsRoot ? "" : std::to_string(::getuid()) + ":"; }
};

/// The facts of one group by "item|key", as text.
std::map<std::string, std::string> facts_of(const std::vector<proto::Facts>& groups,
                                            std::string_view name) {
    std::map<std::string, std::string> facts;
    for (const auto& fact : std::ranges::find(groups, name, &proto::Facts::name)->entries) {
        facts.emplace(fact.item + '|' + fact.key,
                      fact.text.empty() ? std::format("{}", fact.number) : fact.text);
    }
    return facts;
}

std::string bytes(double number) {
    return std::format("{}", number);
}

constexpr std::string_view kApp =
    "[Application]\nname=org.example.Notes\n"
    "runtime=org.example.Platform/x86_64/1\n[Context]\nshared=network;\n";

} // namespace

TEST_CASE("share_out counts each file once per part, and says what is shared") {
    using sources::DiskShare;
    // Parts: two apps, and the repository that has a name for every file.
    const auto shares = sources::share_out(
        {
            {.device = 1, .inode = 1, .bytes = 100, .part = 0}, // only the first app
            {.device = 1, .inode = 1, .bytes = 100, .part = 0}, // under two names
            {.device = 1, .inode = 1, .bytes = 100, .part = 2},
            {.device = 1, .inode = 2, .bytes = 10, .part = 1}, // both apps
            {.device = 1, .inode = 2, .bytes = 10, .part = 2},
            {.device = 1, .inode = 2, .bytes = 10, .part = 0},
            {.device = 2, .inode = 2, .bytes = 1, .part = 1},    // the same number on another disk
            {.device = 1, .inode = 3, .bytes = 1000, .part = 2}, // nobody
            {.device = 1, .inode = 4, .bytes = 5, .part = 9},    // there is no such part
        },
        3);
    CHECK(shares.parts == std::vector<DiskShare>{{.all = 110, .alone = 100},
                                                 {.all = 11, .alone = 1},
                                                 {.all = 1000, .alone = 1000}});
    CHECK(shares.total == 1116);
    CHECK(sources::share_out({}, 1).parts == std::vector<DiskShare>{{}});
}

TEST_CASE("share_out: what is alone plus what is shared is everything") {
    std::mt19937 random{7}; // NOLINT(*-msc51-cpp,*-random-generator-seed): the same on every run
    for (int round = 0; round < 200; ++round) {
        const std::size_t parts = 1 + random() % 5;
        std::vector<sources::Found> files(random() % 60);
        std::map<std::uint64_t, std::set<std::size_t>> users;
        for (auto& file : files) {
            file = {.device = 1, .inode = random() % 20, .bytes = 0, .part = random() % parts};
            file.bytes = file.inode * 7;
            users[file.inode].insert(file.part);
        }
        const auto shares = sources::share_out(files, parts);
        std::uint64_t total = 0;
        std::uint64_t shared = 0;
        for (auto& [inode, of] : users) {
            total += inode * 7;
            if (of.size() > 1) {
                of.erase(parts - 1); // the store doesn't count as a user
            }
            shared += of.size() > 1 ? inode * 7 : 0;
        }
        std::uint64_t alone = 0;
        for (const auto& part : shares.parts) {
            CHECK(part.alone <= part.all);
            alone += part.alone;
        }
        CHECK(shares.total == total);
        CHECK(alone + shared == total);
    }
}

TEST_CASE("Installed Flatpak apps are counted with their add-ons, and shared files only once") {
    const FakeSoftware system;
    const auto root = system.root();
    const auto& at = system.flatpak;
    const std::string app = "app/org.example.Notes/x86_64/stable";
    const std::string locale = "runtime/org.example.Notes.Locale/x86_64/stable";
    const std::string platform = "runtime/org.example.Platform/x86_64/1";
    const std::string orphan = "runtime/org.gone.Codec/x86_64/2";
    system.install(app, kApp);
    system.write(at + app + "/c0/deploy", "flathub\0commit\0\0appdata-name\0\0\0\0Notes\0\0s"s);
    system.install(locale, "[Runtime]\nname=x\n[ExtensionOf]\nref=" + app + "\n");
    system.install(platform, "[Runtime]\nname = org.example.Platform\n"
                             "runtime = org.example.Platform/x86_64/1\n");
    system.install(orphan, "[Runtime]\nname=x\n[ExtensionOf]\nref=app/org.gone.App/x86_64/2\n");
    system.write(at + app + "/c0/files/big", std::string(100'000, 'a'));
    system.write(at + app + "/c0/files/both", std::string(50'000, 'b'));
    system.write(at + locale + "/c0/files/words", std::string(30'000, 'c'));
    system.link_hard(at + app + "/c0/files/both", at + platform + "/c0/files/both");
    system.link_hard(at + app + "/c0/files/big", at + "repo/objects/01");
    system.link_hard(at + app + "/c0/files/both", at + "repo/objects/02");
    system.write(at + "repo/objects/03", std::string(70'000, 'd')); // of nobody any more
    system.link(at + "repo/outside", "/etc");                       // is not followed

    sources::InstalledSoftware software;
    const auto mine = FakeSoftware::mine();
    auto apps = facts_of(software.read(root), "installed apps");
    CHECK(apps[mine + app + "|id"] == "org.example.Notes");
    CHECK(apps[mine + app + "|name"] == "Notes");
    CHECK(apps[mine + app + "|from"] == "flathub");
    CHECK(apps[mine + app + "|kind"] == "app");
    CHECK(apps[mine + app + "|branch"] == "stable");
    CHECK(apps[mine + app + "|runtime"] == "org.example.Platform 1");
    CHECK(apps[mine + app + "|shared"] == "network");
    CHECK(apps[mine + app + "|add-ons"] == "org.example.Notes.Locale/x86_64/stable");
    CHECK(apps[mine + platform + "|kind"] == "runtime");
    CHECK(apps[mine + orphan + "|kind"] == "add-on");
    CHECK(apps[mine + orphan + "|made for"] == "app/org.gone.App/x86_64/2");
    CHECK_FALSE(apps.contains(mine + locale + "|kind"));
    CHECK_FALSE(apps.contains(mine + app + "|disk space")); // not counted yet

    REQUIRE(software.count(root, {}));
    const auto groups = software.read(root);
    apps = facts_of(groups, "installed apps");
    const auto both = system.used({at + app + "/c0/files/both"});
    const auto all = system.used({at + app, at + locale});
    CHECK(apps[mine + app + "|disk space"] == bytes(all));
    CHECK(apps[mine + app + "|only this"] == bytes(all - both));
    auto folders = facts_of(groups, "software folders");
    const auto shown = "/" + at.substr(0, at.size() - 1);
    CHECK(folders[shown + "|kind"] == "Flatpak");
    // Everything once, without the folder itself.
    CHECK(folders[shown + "|disk space"] ==
          bytes(system.used({at}) - system.own_size(shown.substr(1))));
    CHECK(std::stod(folders[shown + "|in no app"]) >= system.used({at + "repo/objects/03"}));
    CHECK_FALSE(software.count(root, {})); // nothing changed

    // An update: counted again.
    system.install(app, kApp, "c1");
    apps = facts_of(software.read(root), "installed apps");
    CHECK_FALSE(apps.contains(mine + app + "|disk space"));
    CHECK(software.count(root, {}));
}

TEST_CASE("Container images share their layers") {
    const FakeSoftware system;
    const auto root = system.root();
    const auto& at = system.storage;
    const auto mine = FakeSoftware::mine();
    system.write(at + "overlay-images/images.json",
                 R"([{"id": "a1", "names": ["demo:1", "demo:latest"], "layer": "upper"},
                     {"id": "b2", "names": null, "layer": "base"},
                     {"id": "c3", "names": ["lost"], "layer": "nowhere"}])");
    system.write(at + "overlay-layers/layers.json",
                 R"([{"id": "base"}, {"id": "upper", "parent": "base"},
                     {"id": "own", "parent": "upper"}])");
    system.write(at + "overlay-containers/containers.json",
                 R"([{"id": "c", "names": ["web"], "image": "a1", "layer": "own",
                      "metadata": "{\"image-name\":\"demo:1\"}"}])");
    system.write(at + "overlay/base/diff/usr/lib", std::string(80'000, 'a'));
    system.write(at + "overlay/upper/diff/usr/app", std::string(40'000, 'b'));
    system.write(at + "overlay/own/diff/tmp/x", std::string(90'000, 'c'));

    sources::InstalledSoftware software;
    auto images = facts_of(software.read(root), "container images");
    CHECK(images[mine + "a1|names"] == "demo:1, demo:latest");
    CHECK(images[mine + "a1|layers"] == "2");
    CHECK(images[mine + "a1|containers"] == "web");
    CHECK_FALSE(images.contains(mine + "a1|disk space"));
    CHECK_FALSE(images.contains(mine + "b2|names"));

    REQUIRE(software.count(root, {}));
    const auto groups = software.read(root);
    images = facts_of(groups, "container images");
    const auto inside = [&](const std::string& layer) {
        return system.used({at + "overlay/" + layer + "/diff"});
    };
    CHECK(images[mine + "a1|disk space"] == bytes(inside("base") + inside("upper")));
    CHECK(images[mine + "a1|only this"] == bytes(inside("upper")));
    CHECK(images[mine + "b2|disk space"] == bytes(inside("base")));
    CHECK(images[mine + "b2|only this"] == "0");
    CHECK(images[mine + "c3|disk space"] == "0");
    auto folders = facts_of(groups, "software folders");
    const auto shown = "/" + at.substr(0, at.size() - 1);
    CHECK(folders[shown + "|disk space"] == bytes(inside("base") + inside("upper")));
    CHECK_FALSE(software.count(root, {})); // a layer never changes
}

TEST_CASE("Software is only read for the one it belongs to") {
    const FakeSoftware system;
    // Somebody whose folder leads into the files of another user.
    system.write("etc/passwd", "eve:x:4242:4242::/home/eve:/bin/sh\n");
    system.install("app/org.example.Notes/x86_64/stable", kApp);
    system.write("elsewhere/app/org.example.Notes/x86_64/stable/c0/metadata", kApp);
    system.link("elsewhere/app/org.example.Notes/x86_64/stable/active", "c0");
    system.link("home/eve/.local/share/flatpak", "/elsewhere");
    system.write("home/eve/.local/share/containers/storage/overlay-images/images.json",
                 R"([{"id": "a1", "layer": "x"}])"); // belongs to who runs the test
    sources::InstalledSoftware software;
    const auto groups = software.read(system.root());
    const auto of_eve = [](const auto& facts) {
        return std::ranges::any_of(facts, [](const auto& fact) {
            return fact.first.starts_with("4242:") || fact.first.starts_with("/home/eve");
        });
    };
    CHECK_FALSE(of_eve(facts_of(groups, "installed apps")));
    CHECK_FALSE(of_eve(facts_of(groups, "container images")));
    CHECK_FALSE(of_eve(facts_of(groups, "software folders")));
}

TEST_CASE("software_folders knows the homes of people, not of services") {
    const FakeSoftware system;
    system.write("etc/passwd", "root:x:0:0::/root:/bin/sh\nann:x:1000:1000::/home/ann:/bin/sh\n"
                               "bob:x:1001:1001::home/bob:\nsvc:x:900:900::/var/svc:\n"
                               "nobody:x:65534:65534::/:\nbroken\nann2:x:1002:1::/home/ann:\n");
    std::vector<std::tuple<std::string, std::uint32_t>> found;
    for (const auto& folder : sources::software_folders(system.root())) {
        found.emplace_back(folder.path, folder.owner);
    }
    CHECK(found == std::vector<std::tuple<std::string, std::uint32_t>>{
                       {"var/lib/flatpak", 0},
                       {"var/lib/containers/storage", 0},
                       {"home/ann/.local/share/flatpak", 1000},
                       {"home/ann/.local/share/containers/storage", 1000}});
}

TEST_CASE("Counting stops when it is asked to, and forgets nothing it needs") {
    const FakeSoftware system;
    system.install("app/org.example.Notes/x86_64/stable", kApp);
    const auto root = system.root();
    sources::InstalledSoftware software;
    static_cast<void>(software.read(root));
    std::stop_source stop;
    stop.request_stop();
    CHECK_FALSE(software.count(root, stop.get_token()));
    static_cast<void>(software.read(root));
    CHECK(software.count(root, {}));

    // The same through the loop: first without sizes, then with them.
    sources::InstalledSoftware fresh;
    std::vector<bool> sizes;
    std::stop_source end;
    sources::follow_installed(
        root, fresh, std::chrono::hours{1},
        [&](const model::Batch& batch) {
            sizes.push_back(std::ranges::contains(batch.facts.front().entries, "disk space",
                                                  &proto::FactEntry::key));
            if (sizes.size() == 2) {
                end.request_stop();
            }
        },
        end.get_token());
    CHECK(sizes == std::vector<bool>{false, true});
}
