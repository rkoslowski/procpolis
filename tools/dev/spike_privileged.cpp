// Spike for M0: can a transient systemd unit with only the capabilities we grant it read another
// process's file descriptors on this machine (SELinux enforcing, image-based host)?
//
// Run through `just spike-priv`, which starts it four times: with no capabilities, with
// CAP_SYS_PTRACE, with CAP_DAC_READ_SEARCH, and with both. Confirmed (results in ADR 0012):
//   - listing /proc/1/fd needs to pass the directory's permission check (owner root, mode 0500),
//     which CAP_DAC_READ_SEARCH bypasses;
//   - readlink on an entry needs a ptrace "read" access check against PID 1, which
//     CAP_SYS_PTRACE grants (subject to SELinux and Yama).
// It prints only counts and fd target types, never paths, so its output is safe to paste.

#include <dirent.h>
#include <unistd.h>

#include <array>
#include <cerrno>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <map>
#include <print>
#include <string>
#include <string_view>

// Single-threaded: strerror() and readdir() are fine here.
// NOLINTBEGIN(concurrency-mt-unsafe)

namespace {

void print_status_line(std::string_view key) {
    std::ifstream status{"/proc/self/status"};
    for (std::string line; std::getline(status, line);) {
        if (line.starts_with(key)) {
            std::println("{}", line);
        }
    }
}

void print_selinux_context() {
    std::ifstream current{"/proc/self/attr/current"};
    std::string context;
    std::getline(current, context, '\0');
    std::println("SELinux context: {}", context.empty() ? "(none)" : context);
}

/// "socket:[123]" → "socket", "/usr/lib/..." → "file", "anon_inode:[eventfd]" → "anon_inode".
std::string kind_of(std::string_view target) {
    if (target.starts_with('/')) {
        return "file";
    }
    return std::string{target.substr(0, target.find(':'))};
}

int run() {
    std::println("uid={} euid={}", ::getuid(), ::geteuid());
    print_status_line("CapEff");
    print_status_line("NoNewPrivs");
    print_selinux_context();

    DIR* dir = ::opendir("/proc/1/fd");
    if (dir == nullptr) {
        std::println("list /proc/1/fd: FAILED ({})", std::strerror(errno));
        return 1;
    }
    int entries = 0;
    int readable = 0;
    int first_errno = 0;
    std::map<std::string, int> kinds;
    while (const dirent* entry = ::readdir(dir)) {
        const std::string_view name{entry->d_name};
        if (name == "." || name == "..") {
            continue;
        }
        ++entries;
        const std::string path = "/proc/1/fd/" + std::string{name};
        std::array<char, 4096> target{};
        const ssize_t n = ::readlink(path.c_str(), target.data(), target.size() - 1);
        if (n < 0) {
            if (first_errno == 0) {
                first_errno = errno;
            }
            continue;
        }
        ++readable;
        ++kinds[kind_of(std::string_view{target.data(), static_cast<std::size_t>(n)})];
    }
    ::closedir(dir);

    std::println("list /proc/1/fd: ok, {} entries", entries);
    if (first_errno != 0) {
        std::println("readlink: {} of {} ok, first error: {}", readable, entries,
                     std::strerror(first_errno));
    } else {
        std::println("readlink: {} of {} ok", readable, entries);
    }
    for (const auto& [kind, count] : kinds) {
        std::println("  {:<12} {}", kind, count);
    }
    return readable == entries && entries > 0 ? 0 : 1;
}

} // namespace

int main() {
    try {
        return run();
    } catch (...) {
        std::fputs("spike failed with an exception\n", stdout);
        return 1;
    }
}

// NOLINTEND(concurrency-mt-unsafe)
