#pragma once

#include <functional>
#include <map>
#include <memory>
#include <string>
#include <string_view>

namespace procpolis::redact {

/// A folder as the allow-list sees it. What isn't in here is private.
struct PublicFolder {
    std::map<std::string, PublicFolder, std::less<>> known;
    /// For every other name in it: the name is private, but what is below may be known, such as
    /// "Documents" in anybody's home.
    std::unique_ptr<PublicFolder> any;
    /// Everything below comes from the distribution.
    bool all{false};
};

struct Step {
    /// Nothing below is known if this is null.
    const PublicFolder* folder{};
    bool is_public{};
};

/// The allow-list for paths, as a tree that starts at "/".
[[nodiscard]] const PublicFolder& public_paths();

/// Goes from a folder to one name in it.
[[nodiscard]] Step step(const PublicFolder* from, std::string_view name);

} // namespace procpolis::redact
