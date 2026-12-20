#include "group_facts.hpp"

#include <fcntl.h>

#include <cstddef>
#include <format>
#include <functional>
#include <map>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace procpolis::sources {

namespace {

constexpr std::string_view kTree = "sys/fs/cgroup";
/// Every user may create groups, so somebody could create a million. A desktop has about 150.
constexpr std::size_t kMostGroups = 2000;

/// Real disks have a device. Those that don't are made of others, such as an encrypted one, or of
/// memory. Counting them too would count the same bytes twice.
bool is_disk(const SystemRoot& root, std::string_view number) {
    return root.open(std::format("sys/dev/block/{}/device", number), O_PATH).has_value();
}

} // namespace

void read_control_groups(const SystemRoot& root, FactList& facts) {
    std::map<std::string, bool, std::less<>> disks;
    const auto counts = [&](std::string_view number) {
        auto known = disks.find(number);
        if (known == disks.end()) {
            known = disks.emplace(number, is_disk(root, number)).first;
        }
        return known->second;
    };
    const auto all_processors =
        root.read(std::format("{}/cpuset.cpus.effective", kTree)).value_or("");
    // Breadth first, so that the large groups are there if it has to end early.
    std::vector<std::string> paths{"/"};
    for (std::size_t i = 0; i < paths.size(); ++i) {
        const std::string path = paths[i]; // a copy, because the list grows
        const auto folder = std::format("{}{}", kTree, path);
        const auto file = [&](std::string_view name) {
            return root.read(std::format("{}/{}", folder, name)).value_or("");
        };
        parse_group_time(path, file("cpu.stat"), facts);
        parse_group_processors(path, file("cpu.max"), facts);
        parse_group_number(path, "memory", file("memory.current"), facts, proto::FactUnit::Bytes);
        parse_group_number(path, "memory limit", file("memory.max"), facts, proto::FactUnit::Bytes);
        parse_group_disks(path, file("io.stat"), counts, facts);
        parse_group_number(path, "threads", file("pids.current"), facts);
        parse_group_number(path, "thread limit", file("pids.max"), facts);
        parse_group_frozen(path, file("cgroup.events"), facts);
        parse_group_cpuset(path, file("cpuset.cpus.effective"), all_processors, facts);
        for (const auto& [name, resource] :
             {std::pair{"cpu.pressure", "a processor"}, std::pair{"memory.pressure", "memory"},
              std::pair{"io.pressure", "a disk"}}) {
            parse_group_waiting(path, resource, file(name), facts);
        }
        for (const std::string& name : root.folders(folder)) {
            if (paths.size() < kMostGroups) {
                paths.push_back(path == "/" ? path + name : std::format("{}/{}", path, name));
            }
        }
    }
}

} // namespace procpolis::sources
