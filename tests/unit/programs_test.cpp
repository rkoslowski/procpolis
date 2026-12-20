#include <procpolis/sources/programs.hpp>

#include <catch2/catch_test_macros.hpp>

#include <sys/stat.h>

#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

using procpolis::proto::ContentKind;
using procpolis::proto::ElfHardening;
using procpolis::sources::is_program_candidate;
using procpolis::sources::parse_program;
using procpolis::sources::read_hardening;

using namespace std::string_view_literals;

namespace {

/// An ELF header with program headers right behind it, of the given types.
std::string elf(bool wide, bool big, std::uint16_t type,
                std::initializer_list<std::uint32_t> headers) {
    std::string bytes(wide ? 64 : 52, '\0');
    const auto put = [&](std::size_t offset, std::uint64_t value, std::size_t size) {
        if (bytes.size() < offset + size) {
            bytes.resize(offset + size, '\0');
        }
        for (std::size_t i = 0; i < size; ++i) {
            const auto shift = 8 * (big ? size - 1 - i : i);
            bytes[offset + i] = static_cast<char>((value >> shift) & 0xffU);
        }
    };
    bytes.replace(0, 4,
                  "\x7f"
                  "ELF");
    bytes[4] = wide ? 2 : 1;
    bytes[5] = big ? 2 : 1;
    put(16, type, 2);
    const std::size_t table = bytes.size();
    const std::size_t entry = wide ? 56 : 32;
    put(wide ? 32 : 28, table, wide ? 8 : 4);
    put(wide ? 54 : 42, entry, 2);
    put(wide ? 56 : 44, headers.size(), 2);
    std::size_t i = 0;
    for (const std::uint32_t header : headers) {
        put(table + i++ * entry, header, 4);
    }
    bytes.resize(table + headers.size() * entry, '\0');
    return bytes;
}

constexpr std::uint32_t kLoad = 1;
constexpr std::uint32_t kInterp = 3;

constexpr std::uint32_t kDynamic = 2;
constexpr std::uint32_t kGnuStack = 0x6474e551;
constexpr std::uint32_t kGnuRelro = 0x6474e552;

struct Segment {
    std::uint32_t type{};
    std::uint32_t flags{};
    std::uint64_t offset{};
    std::uint64_t address{};
    std::uint64_t size{};
};

/// Where the dynamic section and the imported names lie, in the file and once loaded.
constexpr std::uint64_t kTagsAt = 0x400;
constexpr std::uint64_t kNamesAt = 0x800;

/// A whole ELF file: header, program headers, dynamic tags at kTagsAt, names at kNamesAt.
std::string elf_file(bool wide, bool big, std::uint16_t type, const std::vector<Segment>& segments,
                     const std::vector<std::pair<std::uint64_t, std::uint64_t>>& tags,
                     std::string_view names) {
    std::string bytes = elf(wide, big, type, {});
    const auto put = [&](std::size_t offset, std::uint64_t value, std::size_t size) {
        if (bytes.size() < offset + size) {
            bytes.resize(offset + size, '\0');
        }
        for (std::size_t i = 0; i < size; ++i) {
            const auto shift = 8 * (big ? size - 1 - i : i);
            bytes[offset + i] = static_cast<char>((value >> shift) & 0xffU);
        }
    };
    const std::size_t table = bytes.size();
    const std::size_t entry = wide ? 56 : 32;
    const std::size_t word = wide ? 8 : 4;
    put(wide ? 56 : 44, segments.size(), 2);
    for (std::size_t i = 0; i < segments.size(); ++i) {
        const std::size_t at = table + i * entry;
        const Segment& segment = segments[i];
        put(at, segment.type, 4);
        put(at + (wide ? 4 : 24), segment.flags, 4);
        put(at + (wide ? 8 : 4), segment.offset, word);
        put(at + (wide ? 16 : 8), segment.address, word);
        put(at + (wide ? 32 : 16), segment.size, word);
    }
    for (std::size_t i = 0; i < tags.size(); ++i) {
        put(kTagsAt + 2 * i * word, tags[i].first, word);
        put(kTagsAt + (2 * i + 1) * word, tags[i].second, word);
    }
    bytes.resize(std::max<std::size_t>(bytes.size(), kNamesAt), '\0');
    bytes.replace(kNamesAt, names.size(), names);
    return bytes;
}

/// The hardening of a file whose first bytes end with its program headers.
ElfHardening hardening(const std::string& file, std::size_t head) {
    return read_hardening(
        std::string_view{file}.substr(0, head), [&](std::uint64_t offset, std::size_t size) {
            return offset >= file.size() ? std::string{} : file.substr(offset, size);
        });
}

constexpr auto kNames = "\0libc.so.6\0__stack_chk_fail\0__memcpy_chk\0puts\0"sv;

} // namespace

TEST_CASE("read_hardening finds what a program asks for") {
    using enum ElfHardening;
    const std::vector<std::pair<std::uint64_t, std::uint64_t>> tags{
        {5, kNamesAt}, {10, kNames.size()}, {0x6ffffffb, 1}, {0, 0}};
    const std::vector<Segment> hardened{{.type = kLoad, .size = 0x2000},
                                        {.type = kGnuStack, .flags = 6},
                                        {.type = kGnuRelro},
                                        {.type = kDynamic, .offset = kTagsAt, .size = 64}};
    CHECK(hardening(elf_file(true, false, 3, hardened, tags, kNames), 64 + 4 * 56) ==
          (Checked | Pie | NoExecStack | Relro | BindNow | StackProtector | Fortify));
    CHECK(hardening(elf_file(false, true, 3, hardened, {{30, 8}, {0, 0}}, ""), 52 + 4 * 32) ==
          (Checked | Pie | NoExecStack | Relro | BindNow));
    // Old style: fixed address, a stack that may run code, everything bound late.
    CHECK(hardening(elf_file(true, false, 2, {{.type = kGnuStack, .flags = 7}}, {}, ""), 64 + 56) ==
          Checked);
}

TEST_CASE("read_hardening survives broken and hostile ELF files") {
    using enum ElfHardening;
    CHECK(read_hardening("not ELF", {}) == ElfHardening{});
    CHECK(read_hardening(elf(true, false, 3, {kLoad, kLoad}).substr(0, 80), {}) == ElfHardening{});
    // A dynamic section far past the end, names at an address nothing loads, huge sizes.
    const std::vector<std::pair<std::uint64_t, std::uint64_t>> tags{
        {5, 0x9999999}, {10, ~std::uint64_t{}}, {0, 0}};
    const auto lost =
        elf_file(true, false, 3,
                 {{.type = kDynamic, .offset = ~std::uint64_t{} - 4, .size = ~std::uint64_t{}},
                  {.type = kLoad, .address = ~std::uint64_t{} - 8, .size = 64}},
                 tags, "");
    CHECK(hardening(lost, 64 + 2 * 56) == (Checked | Pie));
    std::size_t largest = 0;
    const auto unlimited = elf_file(true, false, 3,
                                    {{.type = kLoad, .size = ~std::uint64_t{}},
                                     {.type = kDynamic, .offset = kTagsAt, .size = 64}},
                                    tags, "");
    CHECK(read_hardening(std::string_view{unlimited}.substr(0, 64 + 2 * 56),
                         [&](std::uint64_t, std::size_t size) {
                             largest = std::max(largest, size);
                             return std::string{};
                         }) == (Checked | Pie));
    CHECK(largest <= std::size_t{512} << 10U);
}

TEST_CASE("parse_program tells programs, libraries and scripts apart") {
    CHECK(parse_program(elf(true, false, 3, {6, kInterp, kLoad}), "ls").kind ==
          ContentKind::Program);
    CHECK(parse_program(elf(true, false, 3, {kLoad, kLoad}), "ld-linux-x86-64.so.2").kind ==
          ContentKind::Library);
    CHECK(parse_program(elf(true, false, 3, {kLoad}), "loader").kind == ContentKind::Library);
    // A library that can also be run, like libc.so.6: its name decides.
    CHECK(parse_program(elf(true, false, 3, {kInterp}), "libc.so.6").kind == ContentKind::Library);
    CHECK(parse_program(elf(false, true, 2, {}), "old").kind == ContentKind::Program);
    CHECK(parse_program(elf(false, true, 3, {kLoad, kInterp}), "pie32").kind ==
          ContentKind::Program);
    CHECK(parse_program(elf(true, false, 1, {}), "a.o").kind == ContentKind::OtherElf);

    const auto script = [](std::string_view text) { return parse_program(text, "x"); };
    CHECK(script("#!/bin/sh -e\necho").interpreter == "sh");
    CHECK(script("#! /usr/bin/python3").interpreter == "python3");
    CHECK(script("#!/usr/bin/env -S LANG=C python3 -u\n").interpreter == "python3");
    CHECK(script("#!/usr/bin/env bash").kind == ContentKind::Script);
    CHECK(script("#!").interpreter.empty());
    CHECK(script("#!" + std::string(500, 'a')).interpreter.size() == 64);
    CHECK(script("echo no line of its own").kind == ContentKind::Other);
    CHECK(script("").kind == ContentKind::Other);
}

TEST_CASE("parse_program survives broken and hostile ELF headers") {
    const auto kind = [](std::string_view bytes) { return parse_program(bytes, "x").kind; };
    CHECK(kind("\x7f"
               "ELF") == ContentKind::OtherElf); // too short for its identification
    auto bytes = elf(true, false, 3, {kInterp});
    bytes[4] = 7; // no such class
    CHECK(kind(bytes) == ContentKind::OtherElf);
    // Program headers beyond what was read, or a table offset at the end of all numbers.
    bytes = elf(true, false, 3, {kLoad});
    for (std::size_t i = 32; i < 40; ++i) {
        bytes[i] = '\xff';
    }
    CHECK(kind(bytes) == ContentKind::Program);
    bytes = elf(true, false, 3, {kLoad});
    bytes[56] = '\xff';
    bytes[57] = '\xff'; // 65535 headers, one of them there
    CHECK(kind(bytes) == ContentKind::Program);
    bytes = elf(true, false, 3, {kLoad});
    bytes[54] = 0; // entries of size 0
    bytes[55] = 0;
    CHECK(kind(bytes) == ContentKind::Program);
    CHECK(kind(elf(true, false, 3, {kLoad}).substr(0, 60)) == ContentKind::Program); // cut off
}

TEST_CASE("Only files that can be run, or are named like libraries, are read") {
    CHECK(is_program_candidate(S_IFREG | 0755, "ls"));
    CHECK(is_program_candidate(S_IFREG | 0644, "libz.so.1.3"));
    CHECK(is_program_candidate(S_IFREG | 0644, "plugin.so"));
    CHECK_FALSE(is_program_candidate(S_IFREG | 0644, "notes.txt"));
    CHECK_FALSE(is_program_candidate(S_IFREG | 0644, "a.sound"));
    CHECK_FALSE(is_program_candidate(S_IFDIR | 0755, "bin"));
    CHECK_FALSE(is_program_candidate(S_IFLNK | 0777, "libz.so"));
    CHECK_FALSE(is_program_candidate(S_IFIFO | 0777, "fifo"));
}
