// Reading the audit log in a real kernel. Opening it needs CAP_AUDIT_READ, and reporting a denial
// CAP_AUDIT_WRITE, so `just bpf-test` runs this in a virtual machine as root. (The service test's
// machine can't: vng boots systemd with audit=off, and adding audit=1 did not bring it back.)

#include <procpolis/common/unique_fd.hpp>
#include <procpolis/sources/audit.hpp>

#include <fcntl.h>
#include <linux/audit.h>
#include <linux/netlink.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <catch2/catch_test_macros.hpp>

#include <array>
#include <chrono>
#include <cstring>
#include <stop_token>
#include <string_view>
#include <thread>
#include <vector>

using namespace procpolis;

namespace {

/// Reports a denial the way the message bus does: an AUDIT_USER_AVC record.
bool report_denial(std::string_view text) {
    const common::UniqueFd audit{::socket(AF_NETLINK, SOCK_RAW | SOCK_CLOEXEC, NETLINK_AUDIT)};
    std::vector<char> message(NLMSG_SPACE(text.size() + 1));
    nlmsghdr header{.nlmsg_len = static_cast<std::uint32_t>(NLMSG_LENGTH(text.size() + 1)),
                    .nlmsg_type = AUDIT_USER_AVC,
                    .nlmsg_flags = NLM_F_REQUEST,
                    .nlmsg_seq = 1,
                    .nlmsg_pid = 0};
    std::memcpy(message.data(), &header, sizeof header);
    std::memcpy(message.data() + NLMSG_HDRLEN, text.data(),
                text.size()); // NOLINT(*-pointer-arithmetic)
    sockaddr_nl kernel{};
    kernel.nl_family = AF_NETLINK;
    // NOLINTNEXTLINE(*-reinterpret-cast): that is how the socket API takes addresses
    return audit && ::sendto(audit.get(), message.data(), message.size(), 0,
                             reinterpret_cast<const sockaddr*>(&kernel), sizeof kernel) >= 0;
}

} // namespace

TEST_CASE("Denials arrive, also without the right it needed to open the log") {
    const auto watch = sources::AuditWatch::open();
    if (!watch) {
        FAIL(watch.error().message());
    }
    std::array<int, 2> ends{};
    REQUIRE(::pipe2(ends.data(), O_CLOEXEC) == 0);
    const common::UniqueFd reading{ends[0]};
    const common::UniqueFd writing{ends[1]};
    const pid_t pid = ::fork();
    REQUIRE(pid >= 0);
    if (pid == 0) {
        constexpr uid_t kNobody = 65534;
        if (::setuid(kNobody) != 0 || sources::AuditWatch::open()) {
            ::_exit(1); // it still has the right
        }
        std::stop_source stop;
        bool seen = false;
        const std::jthread timeout{[&](const std::stop_token& done) {
            for (int i = 0; i < 50 && !done.stop_requested(); ++i) {
                std::this_thread::sleep_for(std::chrono::milliseconds{100});
            }
            stop.request_stop();
        }};
        if (::write(writing.get(), "x", 1) != 1) {
            ::_exit(3);
        }
        sources::follow_audit(
            *watch,
            [&](const model::Batch& batch) {
                for (const proto::Denial& denial : batch.pulses.denials) {
                    seen = seen || (denial.target_class == "dbus" && denial.pid == 4711 &&
                                    denial.from_program);
                }
                if (seen) {
                    stop.request_stop();
                }
            },
            stop.get_token());
        ::_exit(seen ? 0 : 2);
    }
    char byte = 0;
    REQUIRE(::read(reading.get(), &byte, 1) == 1);
    std::this_thread::sleep_for(
        std::chrono::milliseconds{300}); // until it has emptied the old ones
    CHECK(report_denial("avc:  denied  { send_msg } for msgtype=method_call spid=4711 tpid=2 "
                        "scontext=system_u:system_r:test_t:s0 "
                        "tcontext=system_u:system_r:other_t:s0 tclass=dbus permissive=0"));
    int status = 0;
    REQUIRE(::waitpid(pid, &status, 0) == pid);
    CHECK(status == 0);
}
