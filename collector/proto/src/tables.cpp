#include <procpolis/proto/tables.hpp>

#include <algorithm>
#include <cmath>
#include <string>
#include <utility>
#include <vector>

namespace procpolis::proto {

namespace {

std::string_view to_view(const flatbuffers::String* string) {
    return string == nullptr ? std::string_view{} : string->string_view();
}

} // namespace

// CreateVector wants bytes, and names are kept in strings.
flatbuffers::Offset<ByteVector> create_bytes(flatbuffers::FlatBufferBuilder& fbb,
                                             std::string_view text) {
    std::uint8_t* target = nullptr;
    const auto vector = fbb.CreateUninitializedVector(text.size(), &target);
    std::ranges::copy(text, target);
    return vector;
}

flatbuffers::Offset<ByteVector> create_optional_bytes(flatbuffers::FlatBufferBuilder& fbb,
                                                      std::string_view text) {
    return text.empty() ? flatbuffers::Offset<ByteVector>{} : create_bytes(fbb, text);
}

flatbuffers::Offset<Mount> create_mount(flatbuffers::FlatBufferBuilder& fbb,
                                        const MountEntry& mount) {
    return CreateMount(fbb, mount.id, mount.parent, create_bytes(fbb, mount.point),
                       create_bytes(fbb, mount.root), create_bytes(fbb, mount.fs_type),
                       create_bytes(fbb, mount.source), create_bytes(fbb, mount.options),
                       mount.read_only, mount.total, mount.free, mount.available,
                       mount.fs_read_only);
}

flatbuffers::Offset<FactGroup> create_group(flatbuffers::FlatBufferBuilder& fbb,
                                            const Facts& group) {
    std::vector<flatbuffers::Offset<Fact>> facts;
    facts.reserve(group.entries.size());
    // Facts about the same item follow each other, so they can share its bytes.
    flatbuffers::Offset<flatbuffers::Vector<std::uint8_t>> item;
    std::string_view written;
    for (const FactEntry& fact : group.entries) {
        if (fact.item != written) {
            item = fact.item.empty() ? 0 : create_bytes(fbb, fact.item);
            written = fact.item;
        }
        const auto key = fbb.CreateSharedString(fact.key);
        const auto text = fact.text.empty() ? 0 : create_bytes(fbb, fact.text);
        facts.push_back(CreateFact(fbb, item, key, fact.number, text, fact.unit, fact.counter));
    }
    const auto name = fbb.CreateString(group.name);
    return CreateFactGroup(fbb, name, group.read_ns, fbb.CreateVector(facts));
}

std::string_view read_bytes(const ByteVector* bytes) {
    if (bytes == nullptr) {
        return {};
    }
    // NOLINTNEXTLINE(*-reinterpret-cast)
    return {reinterpret_cast<const char*>(bytes->data()), bytes->size()};
}

MountEntry read_mount(const Mount& mount) {
    return {.id = mount.id(),
            .parent = mount.parent(),
            .point = std::string{read_bytes(mount.point())},
            .root = std::string{read_bytes(mount.root())},
            .fs_type = std::string{read_bytes(mount.fs_type())},
            .source = std::string{read_bytes(mount.source())},
            .options = std::string{read_bytes(mount.options())},
            .read_only = mount.read_only(),
            .total = mount.total(),
            .free = mount.free(),
            .available = mount.available(),
            .fs_read_only = mount.fs_read_only()};
}

std::optional<Facts> read_group(const FactGroup& group) {
    Facts facts{
        .name = std::string{to_view(group.name())}, .read_ns = group.read_ns(), .entries = {}};
    if (group.facts() != nullptr) {
        facts.entries.reserve(group.facts()->size());
        for (const Fact* fact : *group.facts()) {
            if (!std::isfinite(fact->number())) {
                return std::nullopt;
            }
            facts.entries.push_back({.item = std::string{read_bytes(fact->item())},
                                     .key = std::string{to_view(fact->key())},
                                     .number = fact->number(),
                                     .text = std::string{read_bytes(fact->text())},
                                     .unit = fact->unit(),
                                     .counter = fact->counter()});
        }
    }
    return facts;
}

} // namespace procpolis::proto
