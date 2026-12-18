#include <procpolis/proto/label.hpp>

#include <mutex>
#include <unordered_set>

namespace procpolis::proto {

namespace {

struct TextHash {
    using is_transparent = void;
    std::size_t operator()(std::string_view text) const noexcept {
        return std::hash<std::string_view>{}(text);
    }
};

} // namespace

Label Label::of(std::string_view text) {
    if (text.empty() || text.size() > kMaxLabelBytes) {
        return {};
    }
    // Node-based, so the address of a text never changes once it is in. The scan threads all
    // come here; a lock per file costs far less than the system calls that read the label.
    static std::mutex mutex;
    static std::unordered_set<std::string, TextHash, std::equal_to<>> texts;
    const std::scoped_lock lock{mutex};
    auto found = texts.find(text);
    if (found == texts.end()) {
        if (texts.size() >= kMaxLabels) {
            return {};
        }
        found = texts.emplace(text).first;
    }
    return Label{&*found};
}

} // namespace procpolis::proto
