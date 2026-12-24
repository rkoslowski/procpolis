#pragma once

#include <procpolis/proto/messages.hpp>

#include <cstddef>
#include <map>
#include <string>
#include <string_view>
#include <vector>

namespace procpolis::redact {

/// Looks for words that must not be in a recording. It knows nothing of the rules of the Redactor
/// and looks at every text of a finished frame, so that a mistake there is found here.
class LeakCheck {
public:
    /// The words, such as the name of the user. Empty ones are ignored.
    explicit LeakCheck(const std::vector<std::string>& denied);

    /// A frame as it was read back from the finished message.
    void look(const proto::Delta& delta);

    /// How often something was found, by the kind of text it was in. Without the word: this goes to
    /// the terminal, or into the log of a build.
    [[nodiscard]] const std::map<std::string, std::size_t, std::less<>>& found() const noexcept {
        return found_;
    }

private:
    void text(std::string_view where, std::string_view text);

    std::vector<std::string> denied_;
    std::map<std::string, std::size_t, std::less<>> found_;
};

/// Whether `text` contains `word`, in any case. A word of up to three letters has to stand alone,
/// because it is a part of too many others.
[[nodiscard]] bool contains_word(std::string_view text, std::string_view word);

} // namespace procpolis::redact
