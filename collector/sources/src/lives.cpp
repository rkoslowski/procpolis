#include <procpolis/sources/lives.hpp>

#include <bpf/libbpf.h>
#include <life_record.h>
#include <lives.skel.h>

#include <poll.h>
#include <sys/stat.h>
#include <sys/types.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <cerrno>
#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <format>
#include <string_view>
#include <system_error>

namespace procpolis::sources {

namespace {

/// At most this many events per read(), so that a storm can't keep it from ever returning.
constexpr std::size_t kMaxEvents = 1000;
/// Threads that end at the same moment report at the same moment, so a few are enough.
constexpr std::size_t kRememberedEnds = 64;

/// What libbpf has to say while it loads a program. It only has functions without a context for
/// this, and it is loaded once, at the start.
std::string& complaints() {
    static std::string text;
    return text;
}

int collect_complaint(libbpf_print_level level, const char* format, va_list args) {
    if (level != LIBBPF_WARN) {
        return 0;
    }
    std::array<char, 1024> line{};
    const int size = std::vsnprintf(line.data(), line.size(), format, args);
    complaints().append(line.data());
    return size;
}

} // namespace

std::optional<Life> parse_life(std::span<const std::byte> record) {
    life_record raw{};
    if (record.size() < sizeof raw) {
        return std::nullopt;
    }
    std::memcpy(&raw, record.data(), sizeof raw);
    Life life{.time = raw.time, .pid = raw.pid, .started = raw.started, .event = {}};
    // NOLINTBEGIN(*-union-access): `kind` says which part is valid. C has nothing better.
    switch (raw.kind) {
    case LIFE_FORK:
        life.event = Fork{.parent = raw.fork.parent};
        return life;
    case LIFE_EXEC: {
        const auto after = record.subspan(sizeof raw);
        std::string path(std::min<std::size_t>(raw.exec.path_size, after.size()), '\0');
        std::memcpy(path.data(), after.data(), path.size());
        // With its NUL, a path that fills the whole space has probably been cut. Half a path is
        // worse than none.
        if (path.size() >= LIFE_PATH_SIZE) {
            path.clear();
        }
        path.resize(std::min(path.find('\0'), path.size()));
        life.event = Exec{.inode = raw.exec.inode, .path = std::move(path)};
        return life;
    }
    case LIFE_EXIT:
        life.event =
            Exit{.status = raw.exit.status, .lasted = std::chrono::nanoseconds{raw.exit.lasted}};
        return life;
    default:
        return std::nullopt;
    }
    // NOLINTEND(*-union-access)
}

void LifeWatch::Free::operator()(lives_bpf* program) const {
    lives_bpf::destroy(program);
}

void LifeWatch::Free::operator()(ring_buffer* buffer) const {
    ring_buffer__free(buffer);
}

std::expected<LifeWatch, std::string> LifeWatch::load() {
    // The kernel counts processes for the whole system. In a container, /proc has other numbers.
    constexpr ino_t kPidsOfTheSystem = 0xeffffffc; // PROC_PID_INIT_INO
    struct stat pids{};
    if (::stat("/proc/self/ns/pid", &pids) != 0 || pids.st_ino != kPidsOfTheSystem) {
        return std::unexpected{std::string{"this is a container with processes of its own"}};
    }
    const auto failure = [](std::string_view what) {
        const std::error_code error = common::last_os_error();
        // Without the rights, what libbpf says is only noise: it is the normal case.
        const bool forbidden = error == std::errc::operation_not_permitted;
        return std::unexpected{
            std::format("{}: {}{}{}", what, error.message(), forbidden ? "" : "\n",
                        forbidden ? std::string{} : std::exchange(complaints(), {}))};
    };
    libbpf_set_print(collect_complaint);

    LifeWatch watch;
    watch.program_.reset(lives_bpf::open_and_load());
    if (!watch.program_) {
        return failure("loading the eBPF program");
    }
    if (lives_bpf::attach(watch.program_.get()) != 0) {
        return failure("attaching the eBPF program");
    }
    watch.inbox_ = std::make_unique<Inbox>();
    watch.buffer_.reset(ring_buffer__new(bpf_map__fd(watch.program_->maps.records), receive,
                                         watch.inbox_.get(), nullptr));
    if (!watch.buffer_) {
        return failure("mapping the buffer of the eBPF program");
    }
    return watch;
}

void LifeWatch::turn(bool on) {
    // What is left from the last time is no news any more.
    while (on && !read(std::chrono::milliseconds{0}).value_or({}).empty()) {
    }
    // Memory that the program in the kernel reads at the same time.
    std::atomic_ref{program_->bss->watching}.store(on ? 1 : 0, std::memory_order_relaxed);
}

std::uint64_t LifeWatch::lost() const {
    return std::atomic_ref{program_->bss->lost}.load(std::memory_order_relaxed);
}

common::Result<std::vector<Life>> LifeWatch::read(std::chrono::milliseconds timeout) {
    pollfd ready{.fd = ring_buffer__epoll_fd(buffer_.get()), .events = POLLIN, .revents = 0};
    if (::poll(&ready, 1, static_cast<int>(timeout.count())) < 0 && errno != EINTR) {
        return common::fail_errno();
    }
    // Not ring_buffer__poll(), which goes on for as long as more arrives.
    if (ring_buffer__consume_n(buffer_.get(), kMaxEvents) < 0) {
        return common::fail_errno();
    }
    return std::exchange(inbox_->lives, {});
}

int LifeWatch::receive(void* inbox, void* data, std::size_t size) {
    auto& [lives, ended] = *static_cast<Inbox*>(inbox);
    auto life = parse_life({static_cast<const std::byte*>(data), size});
    if (!life) {
        return 0;
    }
    if (std::holds_alternative<Exit>(life->event)) {
        const std::pair who{life->pid, life->started};
        if (std::ranges::contains(ended, who)) {
            return 0;
        }
        ended.push_back(who);
        if (ended.size() > kRememberedEnds) {
            ended.pop_front();
        }
    }
    lives.push_back(std::move(*life));
    return 0;
}

} // namespace procpolis::sources
