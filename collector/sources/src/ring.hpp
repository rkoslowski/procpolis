#pragma once

#include <procpolis/common/result.hpp>

#include <bpf/libbpf.h>

#include <poll.h>

#include <cerrno>
#include <chrono>
#include <cstddef>
#include <memory>
#include <optional>
#include <span>
#include <utility>
#include <vector>

namespace procpolis::sources {

/// The ring buffer of an eBPF program: reads its records and turns each into an Item. Can't be
/// moved, because libbpf keeps a pointer to it.
template <typename Item, std::optional<Item> (*Parse)(std::span<const std::byte>)>
class Ring {
public:
    /// `map` belongs to the program, which must outlive this. Throws nothing: see is_open().
    explicit Ring(int map) : buffer_{ring_buffer__new(map, receive, this, nullptr)} {}
    Ring(const Ring&) = delete;
    Ring& operator=(const Ring&) = delete;
    Ring(Ring&&) = delete;
    Ring& operator=(Ring&&) = delete;
    ~Ring() = default;

    [[nodiscard]] bool is_open() const { return buffer_ != nullptr; }

    /// Waits until there is something, but not longer than `timeout`. Returns a thousand at most.
    [[nodiscard]] common::Result<std::vector<Item>> read(std::chrono::milliseconds timeout) {
        constexpr std::size_t kMost = 1000; // so a storm can't keep it from ever returning
        pollfd ready{.fd = ring_buffer__epoll_fd(buffer_.get()), .events = POLLIN, .revents = 0};
        if (::poll(&ready, 1, static_cast<int>(timeout.count())) < 0 && errno != EINTR) {
            return common::fail_errno();
        }
        if (ring_buffer__consume_n(buffer_.get(), kMost) < 0) {
            return common::fail_errno();
        }
        return std::exchange(items_, {});
    }

private:
    struct Free {
        void operator()(ring_buffer* buffer) const { ring_buffer__free(buffer); }
    };
    static int receive(void* ring, void* data, std::size_t size) {
        if (auto item = Parse({static_cast<const std::byte*>(data), size})) {
            static_cast<Ring*>(ring)->items_.push_back(std::move(*item));
        }
        return 0;
    }

    std::vector<Item> items_;
    std::unique_ptr<ring_buffer, Free> buffer_;
};

} // namespace procpolis::sources
