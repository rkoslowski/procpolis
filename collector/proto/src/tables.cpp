#include <procpolis/proto/tables.hpp>

#include <algorithm>
#include <array>
#include <bit>
#include <cmath>
#include <cstdint>
#include <span>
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

flatbuffers::Offset<Rights> create_rights(flatbuffers::FlatBufferBuilder& fbb,
                                          const std::optional<ProcessRights>& rights) {
    if (!rights) {
        return 0;
    }
    const auto list = [&](std::span<const std::uint32_t> values) {
        return values.empty() ? 0 : fbb.CreateVector(values.data(), values.size());
    };
    return CreateRights(fbb, list(rights->uids), list(rights->gids), list(rights->groups),
                        rights->cap_effective, rights->cap_permitted, rights->cap_inheritable,
                        rights->cap_bounding, rights->cap_ambient, rights->no_new_privs,
                        rights->seccomp, rights->seccomp_filters,
                        create_optional_bytes(fbb, rights->label), list(rights->namespaces),
                        list(rights->uid_map), list(rights->gid_map));
}

flatbuffers::Offset<Activity> create_activity(flatbuffers::FlatBufferBuilder& fbb,
                                              const ProcessActivity& activity) {
    std::vector<flatbuffers::Offset<SharedMemory>> memory;
    memory.reserve(activity.memory.size());
    for (const MemoryFile& file : activity.memory) {
        memory.push_back(
            CreateSharedMemory(fbb, file.inode, file.size, create_optional_bytes(fbb, file.name)));
    }
    std::vector<BpfProgram> programs;
    programs.reserve(activity.bpf_programs.size());
    for (const HeldProgram& program : activity.bpf_programs) {
        programs.emplace_back(program.id, program.kind);
    }
    return CreateActivity(
        fbb, activity.id, activity.read_ns, activity.read, activity.written, activity.yielded,
        activity.preempted, activity.oom_score, activity.processor,
        activity.open.empty() ? 0 : fbb.CreateVector(activity.open),
        memory.empty() ? 0 : fbb.CreateVector(memory),
        create_optional_bytes(fbb, activity.thread_names),
        activity.sockets.empty() ? 0 : fbb.CreateVector(activity.sockets),
        activity.pipes.empty() ? 0 : fbb.CreateVector(activity.pipes),
        activity.inputs.empty() ? 0 : fbb.CreateVector(activity.inputs),
        programs.empty() ? 0 : fbb.CreateVectorOfStructs(programs), activity.bpf_maps,
        activity.virtual_machines, activity.virtual_processors, activity.gpu_time,
        activity.gpu_memory, activity.minor_faults, activity.major_faults, activity.waited,
        activity.own_memory, activity.file_memory, activity.shared_memory, activity.stack,
        activity.code, activity.library_code,
        activity.cameras.empty() ? 0 : fbb.CreateVector(activity.cameras),
        activity.microphones.empty() ? 0 : fbb.CreateVector(activity.microphones));
}

flatbuffers::Offset<Socket> create_socket(flatbuffers::FlatBufferBuilder& fbb,
                                          const SocketInfo& socket) {
    return CreateSocket(fbb, socket.id, socket.inode, socket.kind, socket.state,
                        create_optional_bytes(fbb, socket.local), socket.local_port,
                        create_optional_bytes(fbb, socket.remote), socket.remote_port,
                        create_optional_bytes(fbb, socket.path), socket.peer, socket.user,
                        socket.receive_queue, socket.send_queue, socket.rtt, socket.retransmits,
                        socket.sent, socket.received);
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

std::optional<ProcessRights> read_rights(const Rights& table) {
    const auto list = [](const flatbuffers::Vector<std::uint32_t>* values) {
        return values == nullptr ? std::vector<std::uint32_t>{}
                                 : std::vector<std::uint32_t>(values->begin(), values->end());
    };
    ProcessRights rights{.uids = {},
                         .gids = {},
                         .groups = list(table.groups()),
                         .cap_effective = table.cap_effective(),
                         .cap_permitted = table.cap_permitted(),
                         .cap_inheritable = table.cap_inheritable(),
                         .cap_bounding = table.cap_bounding(),
                         .cap_ambient = table.cap_ambient(),
                         .no_new_privs = table.no_new_privs(),
                         .seccomp = table.seccomp(),
                         .seccomp_filters = table.seccomp_filters(),
                         .label = std::string{read_bytes(table.label())},
                         .namespaces = list(table.namespaces()),
                         .uid_map = list(table.uid_map()),
                         .gid_map = list(table.gid_map())};
    const auto uids = list(table.uids());
    const auto gids = list(table.gids());
    // Missing IDs must not be read as 0, because that is root.
    if (uids.size() != rights.uids.size() || gids.size() != rights.gids.size() ||
        (!rights.namespaces.empty() && rights.namespaces.size() != kNamespaceKinds) ||
        rights.uid_map.size() % 3 != 0 || rights.gid_map.size() % 3 != 0) {
        return std::nullopt;
    }
    std::ranges::copy(uids, rights.uids.begin());
    std::ranges::copy(gids, rights.gids.begin());
    return rights;
}

namespace {

/// The Verifier checks the alignment of a vector's length, but not of 8-byte elements after it:
/// reading those would be undefined behavior. read_frame.cpp checks columns the same way.
template <typename T>
bool is_aligned(const flatbuffers::Vector<T>* vector) {
    return vector == nullptr || std::bit_cast<std::uintptr_t>(vector->data()) % alignof(T) == 0;
}

} // namespace

std::optional<ProcessActivity> read_activity(const Activity& table) {
    ProcessActivity activity{.id = table.id(),
                             .read_ns = table.read_ns(),
                             .read = table.read(),
                             .written = table.written(),
                             .yielded = table.yielded(),
                             .preempted = table.preempted(),
                             .oom_score = table.oom_score(),
                             .processor = table.processor(),
                             .thread_names = std::string{read_bytes(table.thread_names())}};
    if (!std::isfinite(activity.read.value_or(0)) || !std::isfinite(activity.written.value_or(0)) ||
        !std::isfinite(activity.yielded) || !std::isfinite(activity.preempted) ||
        !is_aligned(table.sockets()) || !is_aligned(table.pipes())) {
        return std::nullopt;
    }
    if (table.open() != nullptr) {
        activity.open.assign(table.open()->begin(), table.open()->end());
    }
    if (table.sockets() != nullptr) {
        activity.sockets.assign(table.sockets()->begin(), table.sockets()->end());
    }
    if (table.pipes() != nullptr) {
        activity.pipes.assign(table.pipes()->begin(), table.pipes()->end());
    }
    if (table.inputs() != nullptr) {
        activity.inputs.assign(table.inputs()->begin(), table.inputs()->end());
    }
    if (table.bpf_programs() != nullptr) {
        for (const BpfProgram* program : *table.bpf_programs()) {
            activity.bpf_programs.push_back({.id = program->id(), .kind = program->kind()});
        }
    }
    activity.bpf_maps = table.bpf_maps();
    activity.virtual_machines = table.virtual_machines();
    activity.virtual_processors = table.virtual_processors();
    activity.gpu_time = table.gpu_time();
    activity.gpu_memory = table.gpu_memory();
    activity.minor_faults = table.minor_faults();
    activity.major_faults = table.major_faults();
    activity.waited = table.waited();
    activity.own_memory = table.own_memory();
    activity.file_memory = table.file_memory();
    activity.shared_memory = table.shared_memory();
    activity.stack = table.stack();
    activity.code = table.code();
    activity.library_code = table.library_code();
    if (const std::array numbers{activity.gpu_time, activity.gpu_memory, activity.minor_faults,
                                 activity.major_faults, activity.waited, activity.own_memory,
                                 activity.file_memory, activity.shared_memory, activity.stack,
                                 activity.code, activity.library_code};
        !std::ranges::all_of(numbers, [](double number) { return std::isfinite(number); })) {
        return std::nullopt;
    }
    if (table.cameras() != nullptr) {
        activity.cameras.assign(table.cameras()->begin(), table.cameras()->end());
    }
    if (table.microphones() != nullptr) {
        activity.microphones.assign(table.microphones()->begin(), table.microphones()->end());
    }
    if (table.memory() != nullptr) {
        for (const SharedMemory* file : *table.memory()) {
            if (!std::isfinite(file->size())) {
                return std::nullopt;
            }
            activity.memory.push_back({.inode = file->inode(),
                                       .size = file->size(),
                                       .name = std::string{read_bytes(file->name())}});
        }
    }
    return activity;
}

std::optional<SocketInfo> read_socket(const Socket& table) {
    SocketInfo socket{.id = table.id(),
                      .inode = table.inode(),
                      .kind = table.kind(),
                      .state = table.state(),
                      .local = std::string{read_bytes(table.local())},
                      .local_port = table.local_port(),
                      .remote = std::string{read_bytes(table.remote())},
                      .remote_port = table.remote_port(),
                      .path = std::string{read_bytes(table.path())},
                      .peer = table.peer(),
                      .user = table.user(),
                      .receive_queue = table.receive_queue(),
                      .send_queue = table.send_queue(),
                      .rtt = table.rtt(),
                      .retransmits = table.retransmits(),
                      .sent = table.sent(),
                      .received = table.received()};
    const auto is_address = [](std::string_view bytes) {
        return bytes.empty() || bytes.size() == 4 || bytes.size() == 16;
    };
    if (!is_address(socket.local) || !is_address(socket.remote) || socket.kind > SocketKind::MAX) {
        return std::nullopt;
    }
    return socket;
}

flatbuffers::Offset<AclEntries> create_acl_entries(flatbuffers::FlatBufferBuilder& fbb,
                                                   const std::vector<Acl::Entry>& entries) {
    if (entries.empty()) {
        return 0;
    }
    std::vector<AclEntry> structs;
    structs.reserve(entries.size());
    for (const Acl::Entry& entry : entries) {
        structs.emplace_back(entry.tag, entry.permissions, entry.id);
    }
    return fbb.CreateVectorOfStructs(structs);
}

std::optional<std::vector<Acl::Entry>> read_acl_entries(const AclEntries* entries) {
    std::vector<Acl::Entry> result;
    if (entries == nullptr) {
        return result;
    }
    result.reserve(entries->size());
    for (const AclEntry* entry : *entries) {
        const auto tag = std::to_underlying(entry->tag());
        // The six tags are the bits 0 to 5.
        if (!std::has_single_bit(tag) || tag > std::to_underlying(AclTag::MAX) ||
            entry->permissions() > 7) {
            return std::nullopt;
        }
        result.push_back(
            {.tag = entry->tag(), .permissions = entry->permissions(), .id = entry->id()});
    }
    return result;
}

flatbuffers::Offset<AccessDenial> create_denial(flatbuffers::FlatBufferBuilder& fbb,
                                                const proto::Denial& denial) {
    const auto text = [&](const std::string& bytes) { return create_optional_bytes(fbb, bytes); };
    return CreateAccessDenial(fbb, denial.process, denial.pid, text(denial.command),
                              text(denial.permissions), text(denial.target_class),
                              text(denial.source), text(denial.target), text(denial.name),
                              denial.permissive, denial.from_program);
}

proto::Denial read_denial(const AccessDenial& denial) {
    const auto text = [](const ByteVector* bytes) { return std::string{read_bytes(bytes)}; };
    return {.process = denial.process(),
            .pid = denial.pid(),
            .command = text(denial.command()),
            .permissions = text(denial.permissions()),
            .target_class = text(denial.target_class()),
            .source = text(denial.source()),
            .target = text(denial.target()),
            .name = text(denial.name()),
            .permissive = denial.permissive(),
            .from_program = denial.from_program()};
}

flatbuffers::Offset<SignalSent> create_signal(flatbuffers::FlatBufferBuilder& fbb,
                                              const proto::Signal& signal) {
    const auto command = create_optional_bytes(fbb, signal.command);
    const auto sender = create_optional_bytes(fbb, signal.sender_command);
    return CreateSignalSent(fbb, signal.process, signal.pid, command, signal.program,
                            static_cast<std::uint8_t>(signal.number), signal.cause, signal.sender,
                            signal.sender_pid, sender);
}

std::optional<proto::Signal> read_signal(const SignalSent& signal) {
    if (signal.cause() > SignalCause::MAX) {
        return std::nullopt;
    }
    return proto::Signal{.process = signal.process(),
                         .pid = signal.pid(),
                         .command = std::string{read_bytes(signal.command())},
                         .program = signal.program(),
                         .number = signal.number(),
                         .cause = signal.cause(),
                         .sender = signal.sender(),
                         .sender_pid = signal.sender_pid(),
                         .sender_command = std::string{read_bytes(signal.sender_command())}};
}

} // namespace procpolis::proto
