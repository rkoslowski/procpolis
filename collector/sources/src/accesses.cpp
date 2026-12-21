#include <procpolis/sources/accesses.hpp>

#include "bpf_errors.hpp"
#include "fs_ops.hpp"
#include "repeat.hpp"
#include "ring.hpp"

#include <access_record.h>
#include <accesses.skel.h>
#include <bpf/libbpf.h>

#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <cstring>
#include <memory>
#include <system_error>
#include <utility>

namespace procpolis::sources {

std::optional<Access> parse_access(std::span<const std::byte> record) {
    access_record raw{};
    if (record.size() < sizeof raw) {
        return std::nullopt;
    }
    std::memcpy(&raw, record.data(), sizeof raw);
    const auto path =
        std::span{raw.path}.first(std::min<std::size_t>(raw.path_size, sizeof raw.path));
    return Access{.inode = raw.inode,
                  .pid = raw.pid,
                  .written = raw.written != 0,
                  .path = {path.begin(), std::ranges::find(path, '\0')}};
}

struct AccessWatch::Parts {
    struct FreeProgram {
        void operator()(accesses_bpf* loaded) const { accesses_bpf::destroy(loaded); }
    };
    std::unique_ptr<accesses_bpf, FreeProgram> program;
    std::unique_ptr<Ring<Access, parse_access>> ring; // last, so it is freed first
};

void AccessWatch::Free::operator()(Parts* parts) const {
    std::default_delete<Parts>{}(parts);
}

std::expected<AccessWatch, std::string> AccessWatch::load() {
    collect_bpf_complaints();
    AccessWatch watch;
    watch.parts_.reset(std::make_unique<Parts>().release());
    Parts& parts = *watch.parts_;
    parts.program.reset(accesses_bpf::open_and_load());
    if (!parts.program) {
        return std::unexpected{explain_bpf_failure("loading the eBPF program")};
    }
    parts.program->bss->sensor = static_cast<std::uint32_t>(::getpid());
    if (accesses_bpf::attach(parts.program.get()) != 0) {
        return std::unexpected{explain_bpf_failure("attaching the eBPF program")};
    }
    parts.ring =
        std::make_unique<Ring<Access, parse_access>>(bpf_map__fd(parts.program->maps.records));
    if (!parts.ring->is_open()) {
        return std::unexpected{explain_bpf_failure("mapping the buffer of the eBPF program")};
    }
    return watch;
}

void AccessWatch::turn(bool on) {
    while (on && !read(std::chrono::milliseconds{0}).value_or({}).empty()) {
    }
    std::atomic_ref{parts_->program->bss->watching}.store(on ? 1 : 0, std::memory_order_relaxed);
}

common::Result<std::vector<Access>> AccessWatch::read(std::chrono::milliseconds timeout) {
    return parts_->ring->read(timeout);
}

void follow_accesses(AccessWatch& watch, const SystemRoot& system,
                     const std::function<void(model::Batch)>& sink, const std::stop_token& stop) {
    constexpr std::chrono::milliseconds kGather{100};
    constexpr std::chrono::milliseconds kPatience{500}; // how long a stop may have to wait
    watch.turn(true);
    repeat(kGather, stop, [&] {
        const auto accesses = watch.read(kPatience);
        if (!accesses) {
            throw std::system_error{accesses.error(), "reading the accesses the kernel reports"};
        }
        model::Batch batch;
        for (const Access& access : *accesses) {
            // A container has other files at the same paths. Those have other inodes.
            if (const auto file = find_file(system, access.path, access.inode)) {
                batch.pulses.accesses.push_back(
                    {.file = *file, .pid = access.pid, .written = access.written});
            }
        }
        if (!batch.pulses.accesses.empty()) {
            sink(std::move(batch));
        }
    });
    watch.turn(false);
}

} // namespace procpolis::sources
