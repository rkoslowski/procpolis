// procpolis-sensor: reads the state of the system and sends it to procpolis-server.
//
// It can run with rights that the server must not have (ADR 0002, ADR 0018). So it does as little
// else as possible: it knows no network, and it never reads anything from the server.

#include <procpolis/sensor/options.hpp>
#include <procpolis/sensor/rights.hpp>
#include <procpolis/sensor/sensor.hpp>
#include <procpolis/sensor/view.hpp>

#include <procpolis/common/log.hpp>
#include <procpolis/sources/lives.hpp>
#include <procpolis/sources/syscalls.hpp>

#include <linux/capability.h>
#include <sys/resource.h>
#include <unistd.h>

#include <array>
#include <cstddef>
#include <cstdio>
#include <exception>
#include <format>
#include <iterator>
#include <print>
#include <span>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

namespace {

using namespace procpolis;

/// Lets the process open as many descriptors as the administrator allows: following a directory
/// takes one, and each process two. The default is 1024 on most systems, kept low only for programs
/// that use select().
void raise_descriptor_limit() {
    rlimit limit{};
    if (::getrlimit(RLIMIT_NOFILE, &limit) == 0) {
        limit.rlim_cur = limit.rlim_max;
        ::setrlimit(RLIMIT_NOFILE, &limit); // best effort: with less, less of the city is live
    }
}

/// Puts our programs into the kernel, opens the copy of the audit log, and gives up the rights for
/// both, before anybody connects and before anything is read. So no mistake in what comes later can
/// put another program there. Without those rights, the city has everything except who lives too
/// short to be found in /proc.
sensor::Reports ask_kernel(const sensor::Options& options) {
    sensor::Reports reports;
    auto lives = sources::LifeWatch::load();
    if (lives) {
        reports.lives = std::move(*lives);
        common::log_info("the kernel reports every program that starts");
    } else {
        common::log_info("programs that end at once can't be seen: {}", lives.error());
    }
    auto signals = sources::SignalWatch::load();
    if (signals) {
        common::log_info("the kernel reports signals{}",
                         signals->sees_victims() ? " and whom it ends for lack of memory" : "");
        reports.signals = std::move(*signals);
    } else {
        common::log_info("signals can't be seen: {}", signals.error());
    }
    if (options.accesses) {
        auto accesses = sources::AccessWatch::load();
        if (accesses) {
            reports.accesses = std::move(*accesses);
            common::log_info("the kernel reports who reads and writes which file");
        } else {
            common::log_error("reads and writes can't be seen: {}", accesses.error());
        }
    }
    if (options.syscalls) {
        auto syscalls = sources::SyscallCounter::load();
        if (syscalls) {
            reports.syscalls = std::move(*syscalls);
            common::log_info("the kernel counts every system call");
        } else {
            common::log_error("system calls can't be counted: {}", syscalls.error());
        }
    }
    auto audit = sources::AuditWatch::open();
    if (audit) {
        reports.audit = std::move(*audit);
        common::log_info("the kernel copies every audit record, such as SELinux denials");
    } else {
        common::log_info("SELinux denials can't be seen: {}", audit.error().message());
    }
    for (const unsigned right : std::array<unsigned, 3>{CAP_BPF, CAP_PERFMON, CAP_AUDIT_READ}) {
        if (const auto gone = sensor::give_up(right); !gone) {
            throw std::system_error{gone.error(), "giving up a right"};
        }
    }
    return reports;
}

int run(std::span<const std::string_view> args) {
    const auto options = sensor::parse_options(args);
    if (!options) {
        std::print(stderr, "procpolis-sensor: {}\n\n{}", options.error(), sensor::usage());
        return 2;
    }
    if (options->help) {
        std::print("{}", sensor::usage());
        return 0;
    }
    if (options->view_of) {
        if (const auto entered = sensor::enter_view_of(*options->view_of); !entered) {
            std::println(stderr, "procpolis-sensor: --view-of {}: {}", *options->view_of,
                         entered.error().message());
            return 1;
        }
    }
    // A wrong path should be reported now, and not when the first server comes.
    if (const auto files = sensor::open_files(options->roots, options->excludes); !files) {
        std::println(stderr, "procpolis-sensor: {}", files.error());
        return 2;
    }
    raise_descriptor_limit();

    auto reports = ask_kernel(*options);

    const auto listener = sensor::listen_at(options->socket);
    if (!listener) {
        std::println(stderr, "procpolis-sensor: --socket {}: {}", options->socket.string(),
                     listener.error().message());
        return 2;
    }
    const uid_t user = options->user.value_or(::getuid());
    common::log_info("the sensor waits for the server of user {}", user);
    sources::InstalledSoftware software;
    for (;;) {
        const auto server = sensor::accept_server(listener->get(), user);
        common::log_info("the server is connected");
        // Opened again each time: hours may have passed, and every server begins with a new scan.
        if (auto files = sensor::open_files(options->roots, options->excludes)) {
            if (options->view_of) {
                files->mount_table = std::format("/proc/{}/mountinfo", *options->view_of);
            }
            sensor::observe(server.get(), std::move(*files), reports, software);
        } else {
            common::log_error("cannot open the files: {}", files.error());
        }
        common::log_info("the server is gone");
    }
}

} // namespace

int main(int argc, char** argv) {
    try {
        const std::span raw{argv, static_cast<std::size_t>(argc)};
        const std::vector<std::string_view> args(std::next(raw.begin()), raw.end());
        return run(args);
    } catch (const std::exception& e) {
        // fputs, not println: nothing in a last-resort handler may throw again.
        std::fputs("procpolis-sensor: fatal: ", stderr);
        std::fputs(e.what(), stderr);
        std::fputs("\n", stderr);
        return 1;
    } catch (...) {
        std::fputs("procpolis-sensor: fatal: unknown exception\n", stderr);
        return 1;
    }
}
