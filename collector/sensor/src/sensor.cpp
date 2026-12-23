#include <procpolis/sensor/sensor.hpp>

#include <procpolis/common/log.hpp>
#include <procpolis/ipc/messages.hpp>
#include <procpolis/sources/facts.hpp>
#include <procpolis/sources/hotplug.hpp>
#include <procpolis/sources/installed.hpp>
#include <procpolis/sources/journal.hpp>
#include <procpolis/sources/mounts.hpp>
#include <procpolis/sources/network.hpp>
#include <procpolis/sources/processes.hpp>
#include <procpolis/sources/sockets.hpp>
#include <procpolis/sources/units.hpp>

#include <boost/asio/co_spawn.hpp>
#include <boost/asio/io_context.hpp>

#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>

#include <algorithm>
#include <cerrno>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <format>
#include <mutex>
#include <stop_token>
#include <string>
#include <system_error>
#include <thread>
#include <utility>

namespace procpolis::sensor {

namespace asio = boost::asio;

namespace {

/// How often facts are read (ADR 0015).
constexpr std::chrono::seconds kVitalInterval{1};
constexpr std::chrono::seconds kGroupInterval{5};
/// Asking takes milliseconds, but most sockets hardly change.
constexpr std::chrono::seconds kSocketInterval{2};
constexpr std::chrono::seconds kSlowInterval{10};
/// How often it is checked whether something was installed or removed (ADR 0034).
constexpr std::chrono::seconds kInstalledInterval{30};
/// How often all processes are looked at (ADR 0017).
constexpr std::chrono::milliseconds kProcessInterval{500};

void rethrow(const std::exception_ptr& error) {
    if (error) {
        std::rethrow_exception(error);
    }
}

/// Like common::write_all, but if the other side is gone, this is an error and not SIGPIPE.
common::Result<void> send_all(int socket, std::span<const std::uint8_t> bytes) {
    while (!bytes.empty()) {
        const ssize_t sent = ::send(socket, bytes.data(), bytes.size(), MSG_NOSIGNAL);
        if (sent < 0) {
            if (errno == EINTR) {
                continue;
            }
            return common::fail_errno();
        }
        bytes = bytes.subspan(static_cast<std::size_t>(sent));
    }
    return {};
}

/// Reads mounts and files once, then follows changes until `loop` is stopped.
void follow_files(sources::MountSource& mounts, sources::FsSource& files, asio::io_context& loop,
                  const std::stop_token& stop) {
    mounts.read();
    asio::co_spawn(loop, mounts.follow(), rethrow);
    asio::co_spawn(loop, mounts.refresh(), rethrow);

    const auto start = std::chrono::steady_clock::now();
    const auto stats = files.scan(stop);
    const auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - start);
    // Counts only, no paths: they are personal data (CLAUDE.md).
    common::log_info("scanned {} directories in {} ms ({} without permission, {} failed)",
                     stats.directories, elapsed.count(), stats.unreadable, stats.failed);
    asio::co_spawn(loop, files.follow(), rethrow);
    loop.run();
}

} // namespace

std::expected<Files, std::string> open_files(std::span<const std::filesystem::path> roots,
                                             std::span<const std::filesystem::path> excludes) {
    auto opened = sources::open_roots(roots);
    if (!opened) {
        return std::unexpected{std::format("--root {}", opened.error())};
    }
    Files files;
    files.roots = std::move(*opened);
    for (const auto& path : excludes) {
        const auto key = sources::key_of_file(path);
        if (!key) {
            return std::unexpected{
                std::format("--exclude {}: {}", path.string(), key.error().message())};
        }
        files.excluded.insert(*key);
    }
    // Never file by file, whatever root they are in: they are counted instead (ADR 0034).
    // shortcut: one that is created later is scanned until the next server connects.
    for (const auto& folder : sources::software_folders(sources::SystemRoot{})) {
        if (const auto key = sources::key_of_file('/' + folder.path)) {
            files.excluded.insert(*key);
        }
    }
    return files;
}

common::Result<common::UniqueFd> listen_at(const std::filesystem::path& path) {
    sockaddr_un address{};
    address.sun_family = AF_UNIX;
    const std::string& name = path.native();
    if (name.size() >= sizeof address.sun_path) {
        return std::unexpected{std::make_error_code(std::errc::filename_too_long)};
    }
    std::ranges::copy(name, std::begin(address.sun_path));
    common::UniqueFd listener{::socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0)};
    // NOLINTNEXTLINE(*-reinterpret-cast): that is how the socket API takes addresses
    const auto* generic = reinterpret_cast<const sockaddr*>(&address);
    constexpr mode_t kEveryone = 0666; // whoever may write to a socket may connect to it
    if (!listener || ::bind(listener.get(), generic, sizeof address) != 0 ||
        ::chmod(name.c_str(), kEveryone) != 0 || ::listen(listener.get(), 1) != 0) {
        return common::fail_errno();
    }
    return listener;
}

common::UniqueFd accept_server(int listener, uid_t user) {
    for (;;) {
        common::UniqueFd server{::accept4(listener, nullptr, nullptr, SOCK_CLOEXEC)};
        if (!server) {
            if (errno == EINTR || errno == ECONNABORTED) {
                continue;
            }
            throw std::system_error{common::last_os_error(), "accept"};
        }
        // Who it is comes from the kernel, not from the other side, so nobody can lie about it.
        ucred peer{};
        socklen_t size = sizeof peer;
        if (::getsockopt(server.get(), SOL_SOCKET, SO_PEERCRED, &peer, &size) != 0) {
            throw std::system_error{common::last_os_error(), "SO_PEERCRED"};
        }
        if (peer.uid != user) {
            common::log_error("refused a connection from user {}", peer.uid);
            continue;
        }
        // From here on the kernel refuses whatever the server tries to send. So no mistake in this
        // program can ever let the server tell it anything.
        ::shutdown(server.get(), SHUT_RD);
        return server;
    }
}

void observe(int server, Files files, Reports& reports, sources::InstalledSoftware& software) {
    asio::io_context loop{1};
    std::stop_source stopping;
    std::mutex sending;
    std::mutex failing;
    std::exception_ptr failure;

    const auto end = [&] {
        stopping.request_stop();
        loop.stop();
    };
    // Blocks while the server is busy. The source that calls it then looks later, and sees what is
    // true by then: nothing piles up here, and nothing is lost.
    const auto send = [&](std::span<const std::uint8_t> bytes) {
        const std::scoped_lock lock{sending};
        if (!stopping.stop_requested() && !send_all(server, bytes)) {
            end();
        }
    };
    const auto sink = [&](const model::Batch& batch) {
        const auto bytes = ipc::encode(batch);
        if (bytes.size() > ipc::kMaxMessageBytes) {
            // shortcut: the contents of a directory with more than about two million files are left
            // out. Splitting a listing needs a way to say that it goes on, if that ever happens.
            common::log_error("left out observations of {} bytes: too many at once", bytes.size());
            return;
        }
        send(bytes);
    };
    send(ipc::encode(ipc::Hello{}));

    const sources::SystemRoot system;
    sources::MountSource mounts{sink, std::move(files.mount_table)};
    sources::FsSource source{std::move(files.roots), sink, std::move(files.excluded)};
    const auto thread = [&](const auto& work) {
        return std::jthread{[&, work] {
            try {
                work();
            } catch (...) {
                // It would end the process without a word. Instead it is thrown again below.
                {
                    const std::scoped_lock lock{failing};
                    failure = std::current_exception();
                }
                end();
            }
        }};
    };
    const auto stop = stopping.get_token();
    const auto facts = [&](auto readers, auto interval) {
        return thread([&, readers, interval] {
            sources::follow_facts(system, readers, interval, sink, stop);
        });
    };
    {
        auto* const lives = reports.lives ? &*reports.lives : nullptr;
        std::vector<std::jthread> threads;
        threads.push_back(thread([&] { follow_files(mounts, source, loop, stop); }));
        threads.push_back(facts(sources::vital_facts(), kVitalInterval));
        threads.push_back(facts(sources::group_facts(), kGroupInterval));
        threads.push_back(facts(sources::slow_facts(), kSlowInterval));
        threads.push_back(facts(sources::network_facts(), kVitalInterval));
        // On its own, because the first count takes seconds, or longer right after a restart.
        threads.push_back(thread(
            [&] { sources::follow_installed(system, software, kInstalledInterval, sink, stop); }));
        threads.push_back(
            thread([&] { sources::follow_sockets(system, kSocketInterval, sink, stop); }));
        threads.push_back(thread([&] { sources::follow_system_bus(kSlowInterval, sink, stop); }));
        threads.push_back(thread([&] { sources::follow_journal(sink, stop); }));
        threads.push_back(
            thread([&] { sources::follow_devices(system, kSlowInterval, sink, stop); }));
        threads.push_back(thread([&, lives] {
            sources::follow_processes(system, kProcessInterval, lives, sink, stop);
        }));
        if (reports.audit) {
            threads.push_back(thread([&] { sources::follow_audit(*reports.audit, sink, stop); }));
        } else {
            sink(sources::audit_unwatched());
        }
        if (reports.signals) {
            threads.push_back(
                thread([&] { sources::follow_signals(*reports.signals, sink, stop); }));
        }
        if (reports.accesses) {
            threads.push_back(
                thread([&] { sources::follow_accesses(*reports.accesses, system, sink, stop); }));
        }
        if (reports.syscalls) {
            threads.push_back(thread(
                [&] { sources::follow_syscalls(*reports.syscalls, kVitalInterval, sink, stop); }));
        }
    } // joins all of them
    rethrow(failure);
}

} // namespace procpolis::sensor
