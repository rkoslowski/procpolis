#include <procpolis/sources/syscalls.hpp>

#include <asm/unistd.h>
#include <syscall_counts.h>

#include <catch2/catch_test_macros.hpp>

#include <cstdint>
#include <set>
#include <string>
#include <utility>
#include <vector>

using namespace procpolis;

namespace {

std::vector<proto::FactEntry> listed(const std::vector<std::uint64_t>& counts) {
    sources::FactList facts;
    sources::list_syscalls(counts, SYSCALL_NUMBERS, facts);
    return std::move(facts).take();
}

} // namespace

TEST_CASE("System calls are added up over all processors and listed by kind") {
    std::vector<std::uint64_t> counts(std::size_t{3} * SYSCALL_NUMBERS);
    CHECK(listed(counts).empty());
    CHECK(listed({}).empty());

    counts.at(__NR_mmap) = 1;
    counts.at(SYSCALL_NUMBERS + __NR_mmap) = 2;
    counts.at((2 * SYSCALL_NUMBERS) + __NR_mmap) = 4;
    counts.at(500) = 8; // none that we know
    counts.at(SYSCALL_UNKNOWN) = 16;
    counts.at(SYSCALL_32_BIT) = 32;
    const auto facts = listed(counts);
    REQUIRE(facts.size() == 4);
    CHECK(facts[0].item == "memory");
    CHECK(facts[0].key == "mmap");
    CHECK(facts[0].number == 7);
    CHECK(facts[0].counter);
    CHECK(facts[1].key == "number 500");
    CHECK(facts[2].key == "unknown numbers");
    CHECK(facts[3].item == "32-bit programs");
}

TEST_CASE("No two system calls share a name") {
    const auto facts = listed(std::vector<std::uint64_t>(SYSCALL_NUMBERS, 1));
    CHECK(facts.size() == SYSCALL_NUMBERS);
    std::set<std::string> names;
    for (const auto& fact : facts) {
        names.emplace(fact.key);
    }
    CHECK(names.size() == facts.size());
}
