#pragma once

#include <unistd.h>

#include <utility>

namespace procpolis::common {

/// Owns one file descriptor and closes it exactly once (RAII).
///
/// Every kernel handle in Procpolis has an owner like this, so no error path can leak it.
/// Why a small class instead of `std::unique_ptr<int, Deleter>`: a descriptor is a value, not a
/// pointer, and its "empty" state is -1, not nullptr.
class UniqueFd {
public:
    UniqueFd() noexcept = default;
    explicit UniqueFd(int fd) noexcept : fd_{fd} {}

    UniqueFd(UniqueFd&& other) noexcept : fd_{std::exchange(other.fd_, -1)} {}
    UniqueFd& operator=(UniqueFd&& other) noexcept {
        if (this != &other) {
            reset(std::exchange(other.fd_, -1));
        }
        return *this;
    }

    // Copying would mean two owners, and a double close().
    UniqueFd(const UniqueFd&) = delete;
    UniqueFd& operator=(const UniqueFd&) = delete;

    ~UniqueFd() { reset(); }

    [[nodiscard]] int get() const noexcept { return fd_; }
    [[nodiscard]] bool valid() const noexcept { return fd_ >= 0; }
    explicit operator bool() const noexcept { return valid(); }

    /// Gives up ownership without closing. The caller now owns the descriptor.
    [[nodiscard]] int release() noexcept { return std::exchange(fd_, -1); }

    /// Closes the current descriptor (if any) and takes ownership of `fd`.
    void reset(int fd = -1) noexcept {
        if (fd_ >= 0) {
            // close() errors are not actionable here. On Linux the descriptor is released even
            // when close() reports EINTR, so it must never be retried.
            ::close(fd_);
        }
        fd_ = fd;
    }

private:
    int fd_{-1};
};

} // namespace procpolis::common
