#include <procpolis/sources/programs.hpp>

#include "text.hpp"

#include <sys/stat.h>

#include <algorithm>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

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

// From elf.h: program header types and flags, dynamic tags and their flags.
constexpr std::uint64_t kLoad = 1;
constexpr std::uint64_t kDynamic = 2;
constexpr std::uint64_t kGnuStack = 0x6474e551;
constexpr std::uint64_t kGnuRelro = 0x6474e552;
constexpr std::uint64_t kRunnable = 1; // PF_X
constexpr std::uint64_t kStringTable = 5;
constexpr std::uint64_t kStringTableSize = 10;
constexpr std::uint64_t kBindNowTag = 24;
constexpr std::uint64_t kFlags = 30;
constexpr std::uint64_t kFlagBindNow = 8;
constexpr std::uint64_t kFlags1 = 0x6ffffffb;
constexpr std::uint64_t kFlag1Now = 1;
/// Real ones have a few hundred bytes of dynamic section and tens of KiB of names.
constexpr std::size_t kMaxDynamic = std::size_t{64} << 10U;
constexpr std::size_t kMaxNames = std::size_t{512} << 10U;

struct Segment {
    std::uint64_t address{};
    std::uint64_t offset{};
    std::uint64_t size{};
};

/// Where an address of the loaded program is in the file, if a loaded segment has it.
std::optional<std::uint64_t> file_offset(const std::vector<Segment>& loaded,
                                         std::uint64_t address) {
    for (const Segment& segment : loaded) {
        if (address >= segment.address && address - segment.address < segment.size) {
            return segment.offset + (address - segment.address);
        }
    }
    return std::nullopt;
}

/// Imported names that give away how it was compiled.
/// shortcut: the table also holds exported names, so libc (which defines __memcpy_chk) counts as
/// fortified; telling imports apart needs .dynsym and its hash table, worth it if more do.
proto::ElfHardening hardening_of_names(std::string_view names) {
    using proto::ElfHardening;
    auto result = ElfHardening{};
    while (!names.empty()) {
        const auto name = take_until(names, std::string_view{"\0", 1});
        if (name == "__stack_chk_fail" || name == "__stack_chk_guard") {
            result |= ElfHardening::StackProtector;
        } else if (name.starts_with("__") && name.ends_with("_chk")) {
            result |= ElfHardening::Fortify; // __memcpy_chk, __printf_chk, …
        }
    }
    return result;
}

} // namespace

proto::ElfHardening read_hardening(std::string_view head, const ReadAt& read_at) {
    using proto::ElfHardening;
    constexpr std::size_t kIdentSize = 16;
    if (!head.starts_with("\x7f"
                          "ELF") ||
        head.size() < kIdentSize || (head[4] != 1 && head[4] != 2) ||
        (head[5] != 1 && head[5] != 2)) {
        return {};
    }
    const bool wide = head[4] == 2;
    const std::size_t word = wide ? 8 : 4;
    const ElfReader elf{.bytes = head, .big_endian = head[5] == 2};
    const auto type = elf.number(16, 2);
    const auto table = elf.number(wide ? 32 : 28, word);
    const auto entry_size = elf.number(wide ? 54 : 42, 2);
    const auto entries = elf.number(wide ? 56 : 44, 2);
    if (!type || !table || !entry_size || !entries || *entry_size < (wide ? 56U : 32U)) {
        return {};
    }
    auto result = ElfHardening::Checked;
    if (type == kShared) {
        result |= ElfHardening::Pie;
    }
    std::vector<Segment> loaded;
    std::optional<Segment> dynamic;
    for (std::uint64_t i = 0; i < *entries; ++i) {
        const std::uint64_t at = *table + i * *entry_size;
        const auto kind = elf.number(at, 4);
        // The fields are in another order in 32-bit files.
        const auto flags = elf.number(at + (wide ? 4 : 24), 4);
        const auto offset = elf.number(at + (wide ? 8 : 4), word);
        const auto address = elf.number(at + (wide ? 16 : 8), word);
        const auto size = elf.number(at + (wide ? 32 : 16), word);
        if (!kind || !flags || !offset || !address || !size) {
            return {}; // past what was read: the answer would be a guess
        }
        if (*kind == kGnuStack && (*flags & kRunnable) == 0) {
            result |= ElfHardening::NoExecStack;
        } else if (*kind == kGnuRelro) {
            result |= ElfHardening::Relro;
        } else if (*kind == kLoad) {
            loaded.push_back({.address = *address, .offset = *offset, .size = *size});
        } else if (*kind == kDynamic) {
            dynamic = Segment{.address = *address, .offset = *offset, .size = *size};
        }
    }
    if (!dynamic) {
        return result; // linked statically: nothing is imported, nothing bound later
    }
    const std::string section =
        read_at(dynamic->offset, std::min<std::uint64_t>(dynamic->size, kMaxDynamic));
    const ElfReader tags{.bytes = section, .big_endian = elf.big_endian};
    std::optional<std::uint64_t> names_at;
    std::uint64_t names_size = 0;
    for (std::uint64_t at = 0; at + 2 * word <= section.size(); at += 2 * word) {
        const auto tag = tags.number(at, word).value_or(0);
        const auto value = tags.number(at + word, word).value_or(0);
        if (tag == 0) {
            break;
        }
        if (tag == kBindNowTag || (tag == kFlags && (value & kFlagBindNow) != 0) ||
            (tag == kFlags1 && (value & kFlag1Now) != 0)) {
            result |= ElfHardening::BindNow;
        }
        if (tag == kStringTable) {
            names_at = file_offset(loaded, value);
        } else if (tag == kStringTableSize) {
            names_size = value;
        }
    }
    if (names_at) {
        result |=
            hardening_of_names(read_at(*names_at, std::min<std::uint64_t>(names_size, kMaxNames)));
    }
    return result;
}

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
