#include <procpolis/sources/programs.hpp>

#include <catch2/catch_test_macros.hpp>

#include <sys/stat.h>

#include <cstdint>
#include <string>
#include <string_view>

using procpolis::proto::ContentKind;
using procpolis::sources::is_program_candidate;
using procpolis::sources::parse_program;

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

} // namespace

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
