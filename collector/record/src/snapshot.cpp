#include <procpolis/record/snapshot.hpp>

#include <algorithm>
#include <cmath>
#include <format>
#include <iterator>
#include <ranges>
#include <string>
#include <utility>
#include <vector>

namespace procpolis::record {

namespace {

/// In quotes, with everything but printable ASCII as \xNN. So the text survives a terminal and an
/// editor, whatever bytes a file name contains.
std::string quote(std::string_view bytes) {
    std::string result{'"'};
    for (const char c : bytes) {
        if (c >= ' ' && c <= '~' && c != '"' && c != '\\') {
            result += c;
        } else {
            std::format_to(std::back_inserter(result), "\\x{:02x}", static_cast<unsigned char>(c));
        }
    }
    return result += '"';
}

// Doubles are written as integers here, not in the shortest form that identifies them: C++ and
// JavaScript agree on the value of that form, but not on when to use an exponent.

/// A size or an inode number: a double that holds a whole number.
std::string whole(double value) {
    return std::format("{:.0f}", value);
}

/// Any other number, with nine decimals, cut off, not rounded.
std::string decimal(double value) {
    const double size = std::abs(value);
    const double whole_part = std::floor(size);
    return std::format("{}{:.0f}.{:09.0f}", value < 0 ? "-" : "", whole_part,
                       std::floor((size - whole_part) * 1e9));
}

std::string line(const proto::MountEntry& mount) {
    return std::format("mount {} parent={} {} root={} type={} source={} options={} ro={:d} "
                       "fs_ro={:d} total={} free={} available={}\n",
                       mount.id, mount.parent, quote(mount.point), quote(mount.root),
                       quote(mount.fs_type), quote(mount.source), quote(mount.options),
                       mount.read_only, mount.fs_read_only, whole(mount.total), whole(mount.free),
                       whole(mount.available));
}

std::string line(const proto::FsEntity& entity) {
    const proto::FsMeta& meta = entity.meta;
    std::string result = std::format(
        "{} parent={} kind={} mode={:o} attrs={} uid={} gid={} links={} size={} allocated={} "
        "mtime={} inode={} {}",
        entity.id, entity.parent, std::to_underlying(meta.kind), meta.mode,
        std::to_underlying(meta.attrs), meta.uid, meta.gid, meta.links, whole(meta.size),
        whole(meta.allocated), decimal(meta.mtime), whole(meta.inode), quote(entity.name));
    if (!meta.target.empty()) {
        result += " -> " + quote(meta.target);
    }
    if (const proto::Capabilities& granted = meta.capabilities; granted != proto::Capabilities{}) {
        std::format_to(std::back_inserter(result), " caps={:x}/{:x}/{:d}/{}", granted.permitted,
                       granted.inheritable, granted.effective, granted.root_uid);
    }
    if (!meta.label.empty()) {
        result += " label=" + quote(meta.label.text());
    }
    const auto acl = [&](std::string_view key, const std::vector<proto::Acl::Entry>& entries) {
        if (entries.empty()) {
            return;
        }
        std::format_to(std::back_inserter(result), " {}=", key);
        for (const proto::Acl::Entry& entry : entries) {
            std::format_to(std::back_inserter(result), "{}{}:{}:{}",
                           &entry == entries.data() ? "" : ",", std::to_underlying(entry.tag),
                           entry.permissions, entry.id);
        }
    };
    acl("acl", meta.acl.access);
    acl("default_acl", meta.acl.defaults);
    if (!meta.xattrs.empty()) {
        result += " xattrs=" + quote(meta.xattrs);
    }
    if (meta.program) {
        std::format_to(std::back_inserter(result), " content={}",
                       std::to_underlying(meta.program->kind));
        if (!meta.program->interpreter.empty()) {
            result += " interpreter=" + quote(meta.program->interpreter);
        }
        if (meta.program->hardening != proto::ElfHardening{}) {
            std::format_to(std::back_inserter(result), " hardening={}",
                           std::to_underlying(meta.program->hardening));
        }
    }
    return result += '\n';
}

std::string numbers(const std::ranges::input_range auto& values) {
    std::string result;
    for (const auto value : values) {
        std::format_to(std::back_inserter(result), "{}{}", result.empty() ? "" : ",", value);
    }
    return result;
}

std::string line(const proto::ProcessEntity& process) {
    const proto::ProcessInfo& info = process.info;
    std::string result =
        std::format("process {} parent={} program={} pid={} started={} flags={} {} command={} "
                    "exe={} cwd={} root={}\n",
                    process.id, process.parent, process.program, process.pid,
                    decimal(process.started), std::to_underlying(info.flags), quote(info.name),
                    quote(info.command), quote(info.exe), quote(info.cwd), quote(info.root));
    // Lines of their own, and only if there is something to say: older recordings have none.
    if (info.rights) {
        const proto::ProcessRights& rights = *info.rights;
        std::format_to(std::back_inserter(result),
                       "rights {} uids={} gids={} groups={} caps={:x}/{:x}/{:x}/{:x}/{:x} nnp={:d} "
                       "seccomp={}/{} label={} namespaces={} uid_map={} gid_map={}\n",
                       process.id, numbers(rights.uids), numbers(rights.gids),
                       numbers(rights.groups), rights.cap_effective, rights.cap_permitted,
                       rights.cap_inheritable, rights.cap_bounding, rights.cap_ambient,
                       rights.no_new_privs, std::to_underlying(rights.seccomp),
                       rights.seccomp_filters, quote(rights.label), numbers(rights.namespaces),
                       numbers(rights.uid_map), numbers(rights.gid_map));
    }
    if (!info.cgroup.empty()) {
        std::format_to(std::back_inserter(result), "cgroup {} {}\n", process.id,
                       quote(info.cgroup));
    }
    if (info.session != 0 || !info.processors.empty()) {
        std::format_to(std::back_inserter(result),
                       "session {} group={} session={} terminal={} processors={}\n", process.id,
                       info.group, info.session, info.terminal, quote(info.processors));
    }
    if (info.policy != 0 || info.nice != 0 || info.realtime_priority != 0) {
        std::format_to(std::back_inserter(result), "schedule {} policy={} nice={} realtime={}\n",
                       process.id, info.policy, info.nice, info.realtime_priority);
    }
    if (!process.libraries.empty() || process.writable_code != 0) {
        std::format_to(std::back_inserter(result), "code {} libraries={} writable={}\n", process.id,
                       numbers(process.libraries), process.writable_code);
    }
    if (process.tracer != 0) {
        std::format_to(std::back_inserter(result), "tracer {} of={}\n", process.tracer, process.id);
    }
    return result;
}

std::string line(const proto::UsageEntry& entry) {
    const proto::Usage& usage = entry.usage;
    return std::format("usage {} user={} system={} memory={} threads={} state={}\n", entry.id,
                       decimal(usage.user), decimal(usage.system), whole(usage.memory),
                       usage.threads, quote({&usage.state, 1}));
}

std::string line(const proto::ProcessActivity& activity) {
    const auto visible = [](std::optional<double> value) { return value ? whole(*value) : "?"; };
    std::string result = std::format(
        "activity {} time={} read={} written={} yielded={} preempted={} oom={} processor={} "
        "open={} threads={}\n",
        activity.id, activity.read_ns, visible(activity.read), visible(activity.written),
        whole(activity.yielded), whole(activity.preempted), activity.oom_score, activity.processor,
        numbers(activity.open), quote(activity.thread_names));
    for (const proto::MemoryFile& file : activity.memory) {
        std::format_to(std::back_inserter(result), "memory {} of={} size={} {}\n", file.inode,
                       activity.id, whole(file.size), quote(file.name));
    }
    // Only if there is something to say: older recordings have none.
    if (!activity.sockets.empty() || !activity.pipes.empty()) {
        std::format_to(std::back_inserter(result), "channels {} sockets={} pipes={}\n", activity.id,
                       numbers(activity.sockets), numbers(activity.pipes));
    }
    if (!activity.inputs.empty() || !activity.bpf_programs.empty() || activity.bpf_maps > 0) {
        std::string programs;
        for (const proto::HeldProgram& program : activity.bpf_programs) {
            std::format_to(std::back_inserter(programs), "{}{}:{}", programs.empty() ? "" : ",",
                           program.id, program.kind);
        }
        std::format_to(std::back_inserter(result), "held {} inputs={} bpf={} maps={}\n",
                       activity.id, numbers(activity.inputs), programs, activity.bpf_maps);
    }
    if (activity.virtual_machines > 0 || activity.virtual_processors > 0) {
        std::format_to(std::back_inserter(result), "machines {} vms={} vcpus={}\n", activity.id,
                       activity.virtual_machines, activity.virtual_processors);
    }
    if (activity.gpu_time > 0 || activity.gpu_memory > 0) {
        std::format_to(std::back_inserter(result), "gpu {} time={} memory={}\n", activity.id,
                       activity.gpu_time, activity.gpu_memory);
    }
    if (activity.minor_faults > 0 || activity.waited > 0 || activity.own_memory > 0) {
        std::format_to(std::back_inserter(result),
                       "use {} faults={}/{} waited={} own={} files={} shared={} stack={} code={} "
                       "libraries={}\n",
                       activity.id, whole(activity.minor_faults), whole(activity.major_faults),
                       decimal(activity.waited), whole(activity.own_memory),
                       whole(activity.file_memory), whole(activity.shared_memory),
                       whole(activity.stack), whole(activity.code), whole(activity.library_code));
    }
    if (!activity.cameras.empty() || !activity.microphones.empty()) {
        std::format_to(std::back_inserter(result), "watching {} cameras={} microphones={}\n",
                       activity.id, numbers(activity.cameras), numbers(activity.microphones));
    }
    return result;
}

/// An address as bytes in hex, which is what the kernel gives: 7f000001 is 127.0.0.1.
std::string hex(std::string_view bytes) {
    std::string result;
    for (const char c : bytes) {
        std::format_to(std::back_inserter(result), "{:02x}", static_cast<unsigned char>(c));
    }
    return result;
}

std::string line(const proto::SocketInfo& socket) {
    return std::format("socket {} inode={} kind={} state={} local={}:{} remote={}:{} path={} "
                       "peer={} user={} queues={}/{} rtt={} retransmits={} sent={} received={}\n",
                       socket.id, socket.inode, std::to_underlying(socket.kind), socket.state,
                       hex(socket.local), socket.local_port, hex(socket.remote), socket.remote_port,
                       quote(socket.path), socket.peer, socket.user, socket.receive_queue,
                       socket.send_queue, socket.rtt, socket.retransmits, socket.sent,
                       socket.received);
}

std::string line(const proto::Facts& group, const proto::FactEntry& fact) {
    return std::format("fact {} {} {} {} unit={} counter={:d}\n", quote(group.name),
                       quote(fact.item), quote(fact.key),
                       fact.text.empty() ? decimal(fact.number) : quote(fact.text),
                       std::to_underlying(fact.unit), fact.counter);
}

} // namespace

void write_canonical(proto::Snapshot snapshot, const std::function<void(std::string_view)>& sink) {
    sink(std::format("coverage scanning={:d} unwatched={}\n", snapshot.coverage.scanning,
                     snapshot.coverage.unwatched));
    for (const proto::MountEntry& mount : snapshot.mounts) {
        sink(line(mount));
    }
    for (const proto::Facts& group : snapshot.facts) {
        sink(std::format("facts {} read={} count={}\n", quote(group.name), group.read_ns,
                         group.entries.size()));
        for (const proto::FactEntry& fact : group.entries) {
            sink(line(group, fact));
        }
    }
    std::ranges::sort(snapshot.entities, {}, &proto::FsEntity::id);
    for (const proto::FsEntity& entity : snapshot.entities) {
        sink(line(entity));
    }
    std::ranges::sort(snapshot.processes, {}, &proto::ProcessEntity::id);
    for (const proto::ProcessEntity& process : snapshot.processes) {
        sink(line(process));
    }
    if (snapshot.usage) {
        sink(std::format("usage read={}\n", snapshot.usage->read_ns));
        std::ranges::sort(snapshot.usage->entries, {}, &proto::UsageEntry::id);
        for (const proto::UsageEntry& entry : snapshot.usage->entries) {
            sink(line(entry));
        }
    }
    std::ranges::sort(snapshot.activities, {}, &proto::ProcessActivity::id);
    for (const proto::ProcessActivity& activity : snapshot.activities) {
        sink(line(activity));
    }
    std::ranges::sort(snapshot.sockets, {}, &proto::SocketInfo::id);
    for (const proto::SocketInfo& socket : snapshot.sockets) {
        sink(line(socket));
    }
}

std::uint64_t state_hash(proto::Snapshot snapshot) {
    std::uint64_t hash = 0xcbf29ce484222325;
    write_canonical(std::move(snapshot), [&](std::string_view text) {
        for (const char c : text) {
            hash = (hash ^ static_cast<unsigned char>(c)) * 0x100000001b3;
        }
    });
    return hash;
}

} // namespace procpolis::record
