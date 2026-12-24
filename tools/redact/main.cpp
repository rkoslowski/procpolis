// procpolis-redact: makes a recording fit for sharing (ADR 0009, ADR 0041).

#include <procpolis/common/files.hpp>
#include <procpolis/record/reader.hpp>
#include <procpolis/redact/leak_check.hpp>
#include <procpolis/redact/redactor.hpp>

#include <pwd.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <cstdio>
#include <cstdlib>
#include <exception>
#include <expected>
#include <filesystem>
#include <functional>
#include <optional>
#include <print>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace {

using namespace procpolis;

constexpr std::string_view kUsage =
    "usage: procpolis-redact [--deny WORD]... [--keep NAME]... INPUT OUTPUT\n"
    "\n"
    "Writes a copy of a recording without names of people, files, networks and addresses.\n"
    "Only what comes with every Linux keeps its name.\n"
    "\n"
    "  --deny WORD   fail if this is in the result. Always denied: your user name, the name of "
    "this\n"
    "                computer, and the people in the recording\n"
    "  --keep NAME   this name may stay, wherever it is\n"
    "\n"
    "There is no output if anything denied is left. Look at the result before you share it.\n";

struct Options {
    std::vector<std::string> deny;
    std::vector<std::string> keep;
    std::filesystem::path input;
    std::filesystem::path output;
};

std::optional<Options> parse(std::span<const std::string_view> args) {
    Options options;
    std::vector<std::string_view> files;
    for (std::size_t i = 0; i < args.size(); ++i) {
        if (args[i] == "--deny" || args[i] == "--keep") {
            if (i + 1 == args.size() || args[i + 1].empty()) {
                return std::nullopt;
            }
            (args[i] == "--deny" ? options.deny : options.keep).emplace_back(args[i + 1]);
            ++i;
        } else if (args[i].starts_with('-')) {
            return std::nullopt;
        } else {
            files.push_back(args[i]);
        }
    }
    if (files.size() != 2) {
        return std::nullopt;
    }
    options.input = files[0];
    options.output = files[1];
    return options;
}

/// Who runs this, and on what. The recording is probably from here.
std::vector<std::string> names_from_here() {
    std::vector<std::string> names;
    // NOLINTNEXTLINE(concurrency-mt-unsafe): there is only this thread
    if (const passwd* user = ::getpwuid(::getuid()); user != nullptr) {
        names.emplace_back(user->pw_name);
        names.push_back(std::filesystem::path{user->pw_dir}.filename().string());
    }
    std::array<char, 256> host{};
    if (::gethostname(host.data(), host.size() - 1) == 0) {
        const std::string_view name{host.data()};
        names.emplace_back(name.substr(0, name.find('.')));
    }
    std::erase_if(names,
                  [](const std::string& name) { return name == "root" || name == "localhost"; });
    return names;
}

/// Calls `use` with every frame. Everything else is left out, such as errors.
std::expected<void, std::string>
each_frame(std::span<const std::uint8_t> file,
           const std::function<std::expected<void, std::string>(proto::FrameContent)>& use) {
    record::RecordingReader reader{file};
    bool is_first = true;
    while (const auto message = reader.next()) {
        const auto decoded = proto::decode(*message, proto::kMaxServerMessageBytes);
        if (!decoded) {
            return std::unexpected{std::string{proto::to_string(decoded.error())}};
        }
        if (is_first && (*decoded)->body_as_Hello() == nullptr) {
            return std::unexpected{"not a recording"};
        }
        is_first = false;
        if (const proto::Frame* frame = (*decoded)->body_as_Frame(); frame != nullptr) {
            auto content = proto::read_frame(*frame);
            if (!content) {
                return std::unexpected{"a frame contradicts itself"};
            }
            if (auto used = use(*std::move(content)); !used) {
                return used;
            }
        }
    }
    if (is_first) {
        return std::unexpected{"not a recording, or an empty one"};
    }
    return {};
}

/// Removes the file again unless everything went well.
class Output {
public:
    static std::expected<Output, std::string> create(const std::filesystem::path& path) {
        auto file = common::create_private_file(path);
        if (!file) {
            return std::unexpected{file.error().message()};
        }
        return Output{path, *std::move(file)};
    }
    ~Output() {
        if (file_ && !is_good_) {
            std::error_code ignored;
            std::filesystem::remove(path_, ignored);
        }
    }
    Output(Output&&) = default;
    Output& operator=(Output&&) = delete;
    Output(const Output&) = delete;
    Output& operator=(const Output&) = delete;

    std::expected<void, std::string> write(std::span<const std::uint8_t> bytes) {
        if (const auto written = common::write_all(file_.get(), bytes); !written) {
            return std::unexpected{written.error().message()};
        }
        return {};
    }
    void keep() { is_good_ = true; }

private:
    Output(std::filesystem::path path, common::UniqueFd file)
        : path_{std::move(path)}, file_{std::move(file)} {}

    std::filesystem::path path_;
    common::UniqueFd file_;
    bool is_good_{false};
};

int fail(const std::filesystem::path& path, std::string_view why) {
    std::println(stderr, "procpolis-redact: {}: {}", path.string(), why);
    return 2;
}

int run(std::span<const std::string_view> args) {
    if (args.size() == 1 && (args.front() == "--help" || args.front() == "-h")) {
        std::print("{}", kUsage);
        return 0;
    }
    const auto options = parse(args);
    if (!options) {
        std::print(stderr, "{}", kUsage);
        return 2;
    }
    const auto input = common::MappedFile::open(options->input);
    if (!input) {
        return fail(options->input, input.error().message());
    }

    redact::Redactor redactor{options->keep};
    if (const auto read =
            each_frame(input->bytes(),
                       [&](const proto::FrameContent& frame) -> std::expected<void, std::string> {
                           redactor.learn(frame.delta);
                           return {};
                       });
        !read) {
        return fail(options->input, read.error());
    }

    std::vector<std::string> denied = names_from_here();
    denied.insert(denied.end(), redactor.people().begin(), redactor.people().end());
    std::erase_if(denied, [&](const std::string& name) {
        return std::ranges::find(options->keep, name) != options->keep.end();
    });
    denied.insert(denied.end(), options->deny.begin(), options->deny.end());
    redact::LeakCheck check{denied};

    auto output = Output::create(options->output);
    if (!output) {
        return fail(options->output, output.error());
    }
    if (const auto hello = output->write(proto::encode_hello()); !hello) {
        return fail(options->output, hello.error());
    }
    std::size_t frames = 0;
    const auto written = each_frame(
        input->bytes(), [&](proto::FrameContent frame) -> std::expected<void, std::string> {
            redactor.apply(frame.delta);
            const proto::Bytes bytes = proto::encode_again(frame);
            // What counts is what is in the file, so read that again.
            const auto again = proto::decode(bytes, proto::kMaxServerMessageBytes);
            const auto content = again ? proto::read_frame(*(*again)->body_as_Frame())
                                       : std::optional<proto::FrameContent>{};
            if (!content) {
                return std::unexpected{"could not be checked"};
            }
            check.look(content->delta);
            ++frames;
            return output->write(bytes);
        });
    if (!written) {
        return fail(options->output, written.error());
    }
    if (!check.found().empty()) {
        std::println(stderr, "procpolis-redact: something denied is left, so there is no output:");
        for (const auto& [where, times] : check.found()) {
            std::println(stderr, "  {} times in {}", times, where);
        }
        std::println(stderr, "If that is only a common word, allow it with --keep.");
        return 1;
    }
    output->keep();
    std::println("frames        {}", frames);
    std::println("replaced      {} names", redactor.replaced());
    std::println("leak check    none of {} words is left", denied.size());
    if (!redactor.unknown_groups().empty()) {
        std::print("left out      the facts about");
        std::string_view separator = " ";
        for (const std::string& group : redactor.unknown_groups()) {
            std::print("{}{}", separator, redact::is_plain(group) ? group : "?");
            separator = ", ";
        }
        std::println("");
    }
    return 0;
}

} // namespace

int main(int argc, char** argv) {
    try {
        const std::span raw{argv, static_cast<std::size_t>(argc)};
        const std::vector<std::string_view> args(raw.begin() + std::min(argc, 1), raw.end());
        return run(args);
    } catch (const std::exception& e) {
        std::fputs("procpolis-redact: fatal: ", stderr);
        std::fputs(e.what(), stderr);
        std::fputs("\n", stderr);
        return 2;
    }
}
