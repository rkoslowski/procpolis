#pragma once

#include <cstddef>
#include <functional>
#include <string>
#include <string_view>

namespace procpolis::proto {

/// The most distinct labels a process keeps. Also the most that one message can name, because the
/// wire numbers them with an unsigned short (FsCreates.labels).
inline constexpr std::size_t kMaxLabels = 65535;
/// Longer texts are no SELinux label. The kernel limits them to a page.
inline constexpr std::size_t kMaxLabelBytes = 4096;

/// An SELinux label, such as "system_u:object_r:bin_t:s0", kept once however many files have it:
/// the 200,000 files of /usr share 385. Copying one copies a pointer. Two labels are equal if their
/// texts are. The empty label means "none".
class Label {
public:
    Label() = default;

    /// Thread safe. Returns the empty label for an empty or overlong text, and for every new text
    /// once there are kMaxLabels. shortcut: those files then show no label; raise the limit if a
    /// system ever comes near it (each container has its own pair of categories, so maybe one day).
    [[nodiscard]] static Label of(std::string_view text);

    [[nodiscard]] std::string_view text() const noexcept {
        return text_ == nullptr ? std::string_view{} : std::string_view{*text_};
    }
    [[nodiscard]] bool empty() const noexcept { return text_ == nullptr; }

    // One copy per text, so comparing the addresses compares the texts.
    bool operator==(const Label&) const = default;

    friend std::size_t hash_value(const Label& label) noexcept {
        return std::hash<const void*>{}(label.text_);
    }

private:
    explicit Label(const std::string* text) : text_{text} {}

    const std::string* text_{nullptr};
};

} // namespace procpolis::proto

template <>
struct std::hash<procpolis::proto::Label> {
    std::size_t operator()(const procpolis::proto::Label& label) const noexcept {
        return hash_value(label);
    }
};
