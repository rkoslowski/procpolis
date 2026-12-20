#include <procpolis/sources/programs.hpp>

#include "text.hpp"

#include <sys/stat.h>

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace procpolis::sources {

namespace {

// From elf.h, which a reader of untrusted bytes is better off not casting structs onto.
constexpr std::uint16_t kExecutable = 2;
constexpr std::uint16_t kShared = 3;
constexpr std::uint32_t kInterpreter = 3; // PT_INTERP
constexpr std::size_t kMaxInterpreter = 64;

bool is_library_name(std::string_view name) {
    return name.ends_with(".so") || name.find(".so.") != std::string_view::npos;
}

/// Reads ELF numbers of either byte order, and nothing past the end.
struct ElfReader {
    std::string_view bytes;
    bool big_endian{};

    [[nodiscard]] std::optional<std::uint64_t> number(std::uint64_t offset,
                                                      std::size_t size) const {
        if (offset > bytes.size() || size > bytes.size() - offset) {
            return std::nullopt;
        }
        std::uint64_t value = 0;
        for (std::size_t i = 0; i < size; ++i) {
            const auto byte =
                static_cast<unsigned char>(bytes[offset + (big_endian ? i : size - 1 - i)]);
            value = (value << 8U) | byte;
        }
        return value;
    }
};

proto::ContentKind elf_kind(std::string_view head, std::string_view name) {
    using proto::ContentKind;
    constexpr std::size_t kIdentSize = 16;
    const auto elf_class = head.size() >= kIdentSize ? head[4] : 0; // 1: 32 bits, 2: 64 bits
    const auto order = head.size() >= kIdentSize ? head[5] : 0;     // 1: little, 2: big endian
    if ((elf_class != 1 && elf_class != 2) || (order != 1 && order != 2)) {
        return ContentKind::OtherElf;
    }
    const bool wide = elf_class == 2;
    const ElfReader elf{.bytes = head, .big_endian = order == 2};
    const auto type = elf.number(16, 2);
    if (type == kExecutable) {
        return ContentKind::Program;
    }
    if (type != kShared) {
        return ContentKind::OtherElf; // an object file, a core dump, or something broken
    }
    // Shared: a library, or a program that may be loaded anywhere (PIE), which names its loader.
    if (is_library_name(name)) {
        return ContentKind::Library;
    }
    const auto table = elf.number(wide ? 32 : 28, wide ? 8 : 4);
    const auto entry_size = elf.number(wide ? 54 : 42, 2);
    const auto entries = elf.number(wide ? 56 : 44, 2);
    if (!table || !entry_size || !entries || *entry_size < 4) {
        return ContentKind::Program;
    }
    for (std::uint64_t i = 0; i < *entries; ++i) {
        const auto kind = elf.number(*table + i * *entry_size, 4);
        if (!kind) {
            return ContentKind::Program; // beyond what was read: it has a loader, most likely
        }
        if (*kind == kInterpreter) {
            return ContentKind::Program;
        }
    }
    return ContentKind::Library;
}

/// "#!/usr/bin/env -S python3 -u" says python3, "#! /bin/sh -e" says sh.
std::string interpreter_of(std::string_view head) {
    std::string_view line = head.substr(2);
    line = line.substr(0, line.find('\n'));
    const auto last_part = [](std::string_view path) { return path.substr(path.rfind('/') + 1); };
    auto word = last_part(take_word(line));
    if (word == "env") {
        // Options and VAR=value come before the program.
        for (word = take_word(line);
             word.starts_with('-') || word.find('=') != std::string_view::npos;
             word = take_word(line)) {
        }
        word = last_part(word);
    }
    return std::string{word.substr(0, kMaxInterpreter)};
}

} // namespace

bool is_program_candidate(std::uint32_t mode, std::string_view name) {
    constexpr std::uint32_t kAnyExecute = S_IXUSR | S_IXGRP | S_IXOTH;
    return S_ISREG(mode) && ((mode & kAnyExecute) != 0 || is_library_name(name));
}

proto::ProgramInfo parse_program(std::string_view head, std::string_view name) {
    if (head.starts_with("\x7f"
                         "ELF")) {
        return {.kind = elf_kind(head, name), .interpreter = {}};
    }
    if (head.starts_with("#!")) {
        return {.kind = proto::ContentKind::Script, .interpreter = interpreter_of(head)};
    }
    return {.kind = proto::ContentKind::Other, .interpreter = {}};
}

} // namespace procpolis::sources
