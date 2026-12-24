#pragma once

#include <procpolis/proto/messages.hpp>
#include <procpolis/redact/public_paths.hpp>

#include <cstddef>
#include <cstdint>
#include <functional>
#include <set>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace procpolis::redact {

struct TextHash {
    using is_transparent = void;
    std::size_t operator()(std::string_view text) const noexcept {
        return std::hash<std::string_view>{}(text);
    }
};
using TextSet = std::unordered_set<std::string, TextHash, std::equal_to<>>;

/// Whether a text looks like something that kernels and makers of hardware write: short, printable,
/// and without an address, an ID or a serial number in it.
[[nodiscard]] bool is_plain(std::string_view text);

/// Replaces everything private in a recording by "name-1", "name-2", ... (ADR 0041).
///
/// It goes by what may stay, not by what must go: a text stays only if a rule names it. The same
/// text always gets the same number, so a process still belongs to its file, and a folder to its
/// owner. Numbers and not hashes, because whoever guesses a name can check it against a hash.
class Redactor {
public:
    /// `keep`: names that may stay wherever they are.
    explicit Redactor(std::vector<std::string> keep = {});

    /// The first pass, over all frames: collects the names of programs and units that come with the
    /// distribution, because a process can come before the file it runs.
    void learn(const proto::Delta& delta);

    /// The second pass. The names of the entities then point into this object or, as before, into
    /// the message.
    void apply(proto::Delta& delta);

    /// Names of people in what learn() saw. They must not be in the result.
    [[nodiscard]] const std::set<std::string>& people() const noexcept { return people_; }
    /// Groups of facts that were left out, because no rule says what is in them.
    [[nodiscard]] const std::set<std::string>& unknown_groups() const noexcept {
        return unknown_groups_;
    }
    [[nodiscard]] std::size_t replaced() const noexcept { return placeholders_.size(); }

    // What the rules are made of. Public for the tests.

    /// A name of its own: stays if a program or unit of the distribution has it.
    [[nodiscard]] std::string word(std::string_view text);
    /// An absolute path stays as far as the allow-list knows it.
    [[nodiscard]] std::string path(std::string_view text);
    /// A unit of systemd. What it is, such as ".service", always stays.
    [[nodiscard]] std::string unit(std::string_view text);
    /// The path of a control group, which is made of units.
    [[nodiscard]] std::string control_group(std::string_view text);
    [[nodiscard]] std::string user(std::string_view text);
    [[nodiscard]] std::string network_interface(std::string_view text);
    [[nodiscard]] static std::string label(std::string_view text);
    /// 4 or 16 raw bytes. Only the first or the first two stay.
    [[nodiscard]] static std::string address(std::string_view bytes);

private:
    /// A damaged recording could have any number of them.
    static constexpr std::size_t kMaxUnknownGroups = 100;

    struct Place {
        std::uint32_t parent{};
        /// Of the real name, to see whether it is still the same.
        std::size_t name_hash{};
        const PublicFolder* folder{};
        bool is_public{};
    };

    /// Always the same one for the same text. Stays where it is in memory.
    const std::string& placeholder(std::string_view text);
    /// The folders from "/" down to this one.
    std::vector<const PublicFolder*> way_to(std::uint32_t id) const;
    std::string path_from(std::vector<const PublicFolder*> way, std::string_view text);
    Place place(const proto::FsEntity& entity);

    void entity(proto::FsEntity& entity);
    void mount(proto::MountEntry& mount);
    void process(proto::ProcessEntity& process);
    void activity(proto::ProcessActivity& activity);
    void socket(proto::SocketInfo& socket);
    void happened(proto::Happened& happened);
    void facts(std::vector<proto::Facts>& groups);
    /// Returns false if it has to be left out.
    bool fact(std::string_view group, proto::FactEntry& fact);

    TextSet keep_;
    /// Programs and units of the distribution.
    TextSet public_names_;
    std::unordered_map<std::string, std::string, TextHash, std::equal_to<>> placeholders_;
    /// The tops of the trees, whose names are whole paths.
    std::unordered_map<std::string, std::string> roots_;
    std::unordered_map<std::uint32_t, Place> places_;
    bool is_learning_{true};
    std::set<std::string> people_;
    std::set<std::string> unknown_groups_;
};

} // namespace procpolis::redact
