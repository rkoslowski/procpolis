// libFuzzer target: the parser of sudoers files. Root writes them, but a mistake there should never
// take the sensor down. Build with `cmake --preset fuzz`, run with `just fuzz sudoers`.

#include <procpolis/sources/sudoers.hpp>

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string_view>

using namespace procpolis::sources;

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    const std::string_view text{reinterpret_cast<const char*>(data),
                                size}; // NOLINT(*-reinterpret-cast)
    SudoRules rules;
    parse_sudoers(text, rules);
    parse_sudoers(text, rules); // twice, as a second file that builds on the first
    if (rules.who.size() > SudoRules::kMaxEntries ||
        rules.user_aliases.size() > SudoRules::kMaxEntries ||
        rules.includes.size() > SudoRules::kMaxEntries) {
        std::abort();
    }
    for (const auto& [who, power] : rules.who) {
        if (power.commands.size() > SudoRules::kMaxCommands) {
            std::abort();
        }
    }
    return 0;
}
