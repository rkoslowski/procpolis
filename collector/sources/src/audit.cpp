#include <procpolis/sources/audit.hpp>

#include <linux/audit.h>
#include <linux/netlink.h>
#include <poll.h>
#include <sys/socket.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <cerrno>
#include <charconv>
#include <chrono>
#include <cstddef>
#include <cstring>
#include <map>
#include <utility>
#include <vector>

namespace procpolis::sources {

namespace {

/// The most denials one batch carries; the model keeps fewer per frame anyway.
constexpr std::size_t kMaxDenials = 1000;

std::string_view trim(std::string_view text) {
    const auto first = text.find_first_not_of(' ');
    if (first == std::string_view::npos) {
        return {};
    }
    return text.substr(first, text.find_last_not_of(' ') - first + 1);
}

/// Texts from users that contain a space, a quote or a control character are written as hex,
/// without quotes (audit_log_untrustedstring); all others in quotes.
std::string untrusted(std::string_view value) {
    if (value.size() >= 2 && value.front() == '"' && value.back() == '"') {
        return std::string{value.substr(1, value.size() - 2)};
    }
    const bool hex = value.size() % 2 == 0 && std::ranges::all_of(value, [](char c) {
                         return std::isxdigit(static_cast<unsigned char>(c)) != 0;
                     });
    if (!hex) {
        return std::string{value}; // such as "?" for an unknown name
    }
    std::string bytes;
    for (std::size_t i = 0; i < value.size(); i += 2) {
        unsigned byte = 0;
        std::from_chars(value.data() + i, value.data() + i + 2, byte,
                        16); // NOLINT(*-pointer-arithmetic)
        bytes.push_back(static_cast<char>(byte));
    }
    return bytes;
}

/// Calls `use(key, value)` for each "key=value" between spaces.
void for_each_field(std::string_view text, auto&& use) {
    while (!text.empty()) {
        const auto end = text.find(' ');
        const std::string_view token = text.substr(0, end);
        text.remove_prefix(end == std::string_view::npos ? text.size() : end + 1);
        const auto equals = token.find('=');
        if (equals == std::string_view::npos) {
            continue;
        }
        std::string_view value = token.substr(equals + 1);
        if (value.ends_with('\'')) {
            value.remove_suffix(1); // the end of msg='...'
        }
        use(token.substr(0, equals), value);
    }
}

void read_number(std::string_view value, std::uint32_t& into) {
    std::from_chars(value.data(), value.data() + value.size(),
                    into); // NOLINT(*-pointer-arithmetic)
}

// AppArmor writes its denials as records of the same type, in its own words: "apparmor="DENIED"
// operation="open" class="file" profile="who" name="/etc/passwd" pid=2107 comm="who"
// requested_mask="r" denied_mask="r" fsuid=0 ouid=0". Its rules are about a profile and a path, a
// capability or a kind of network, not about two types. "ALLOWED" is what a profile that only
// complains would have refused; "AUDIT" and "STATUS" are no denials.
std::optional<proto::Denial> parse_apparmor(std::string_view text, bool from_program) {
    proto::Denial denial{.from_program = from_program};
    std::string verdict;
    std::string kind; // the target of what isn't about a file
    for_each_field(text, [&](std::string_view key, std::string_view value) {
        if (key == "apparmor") {
            verdict = untrusted(value);
        } else if (key == "operation") {
            denial.permissions = untrusted(value);
        } else if (key == "class") {
            denial.target_class = untrusted(value);
        } else if (key == "profile" || key == "label") { // "label" in what the message bus reports
            denial.source = untrusted(value);
        } else if (key == "name") {
            denial.name = untrusted(value);
        } else if (key == "capname" || key == "family") {
            kind = untrusted(value);
        } else if (key == "pid") {
            read_number(value, denial.pid);
        } else if (key == "comm") {
            denial.command = untrusted(value);
        }
    });
    if ((verdict != "DENIED" && verdict != "ALLOWED") || denial.source.empty()) {
        return std::nullopt;
    }
    denial.permissive = verdict == "ALLOWED";
    denial.target = !denial.name.empty() ? denial.name : !kind.empty() ? kind : "?";
    if (denial.target_class.empty()) {
        denial.target_class = denial.name.empty() ? "request" : "file"; // before Linux 6.8
    }
    return denial;
}

} // namespace

// "avc:  denied  { read write } for  pid=4711 comm="cat" name="shadow" dev="dm-0" ino=123
// scontext=... tcontext=... tclass=file permissive=0". In a USER_AVC record, the same stands inside
// msg='...', after the pid of the program that reports it, which is why only what follows "avc:"
// counts.
std::optional<proto::Denial> parse_denial(std::string_view text, bool from_program) {
    // What stands first decides: names further on are chosen by whoever was refused.
    const auto avc = text.find("avc:");
    if (const auto apparmor = text.find("apparmor=\""); apparmor < avc) {
        return parse_apparmor(text.substr(apparmor), from_program);
    }
    if (avc == std::string_view::npos) {
        return std::nullopt;
    }
    std::string_view rest = trim(text.substr(avc + 4));
    if (!rest.starts_with("denied")) {
        return std::nullopt;
    }
    const auto open = rest.find('{');
    const auto close = rest.find('}');
    if (open == std::string_view::npos || close == std::string_view::npos || close < open) {
        return std::nullopt;
    }
    proto::Denial denial{.permissions = std::string{trim(rest.substr(open + 1, close - open - 1))},
                         .from_program = from_program};
    std::string path;
    std::uint32_t sender = 0; // spid: who sent a message on the bus
    for_each_field(rest.substr(close + 1), [&](std::string_view key, std::string_view value) {
        if (key == "pid") {
            read_number(value, denial.pid);
        } else if (key == "spid") {
            read_number(value, sender);
        } else if (key == "comm") {
            denial.command = untrusted(value);
        } else if (key == "name") {
            denial.name = untrusted(value);
        } else if (key == "path") {
            path = untrusted(value);
        } else if (key == "scontext") {
            denial.source = value;
        } else if (key == "tcontext") {
            denial.target = value;
        } else if (key == "tclass") {
            denial.target_class = value;
        } else if (key == "permissive") {
            denial.permissive = value == "1";
        }
    });
    if (denial.source.empty() || denial.target.empty() || denial.target_class.empty()) {
        return std::nullopt;
    }
    if (!path.empty()) {
        denial.name = std::move(path); // the whole path says more than the last name
    }
    if (denial.pid == 0) {
        denial.pid = sender;
    }
    return denial;
}

std::string audit_type_name(std::uint16_t type) {
    // The numbers below 1200 belong to programs and are defined by libaudit, not the kernel. They
    // never change.
    static constexpr std::array<std::pair<std::uint16_t, std::string_view>, 29> kNames{{
        {1006, "LOGIN"},
        {1100, "USER_AUTH"},
        {1101, "USER_ACCT"},
        {1103, "CRED_ACQ"},
        {1104, "CRED_DISP"},
        {1105, "USER_START"},
        {1106, "USER_END"},
        {AUDIT_USER_AVC, "USER_AVC"},
        {1110, "CRED_REFR"},
        {1112, "USER_LOGIN"},
        {1123, "USER_CMD"},
        {1130, "SERVICE_START"},
        {1131, "SERVICE_STOP"},
        {AUDIT_DAEMON_START, "DAEMON_START"},
        {AUDIT_SYSCALL, "SYSCALL"},
        {AUDIT_PATH, "PATH"},
        {AUDIT_CONFIG_CHANGE, "CONFIG_CHANGE"},
        {AUDIT_CWD, "CWD"},
        {AUDIT_EXECVE, "EXECVE"},
        {AUDIT_NETFILTER_CFG, "NETFILTER_CFG"},
        {AUDIT_PROCTITLE, "PROCTITLE"},
        {AUDIT_KERN_MODULE, "KERN_MODULE"},
        {AUDIT_BPF, "BPF"},
        {AUDIT_AVC, "AVC"},
        {AUDIT_SELINUX_ERR, "SELINUX_ERR"},
        {AUDIT_MAC_POLICY_LOAD, "MAC_POLICY_LOAD"},
        {AUDIT_MAC_STATUS, "MAC_STATUS"},
        {AUDIT_ANOM_ABEND, "ANOM_ABEND"},
        {AUDIT_EOE, "EOE"},
    }};
    const auto known =
        std::ranges::find(kNames, type, &std::pair<std::uint16_t, std::string_view>::first);
    return known == kNames.end() ? std::to_string(type) : std::string{known->second};
}

common::Result<AuditWatch> AuditWatch::open() {
    common::UniqueFd fd{::socket(AF_NETLINK, SOCK_RAW | SOCK_CLOEXEC, NETLINK_AUDIT)};
    if (!fd) {
        return common::fail_errno();
    }
    sockaddr_nl address{};
    address.nl_family = AF_NETLINK;
    address.nl_groups = 1U << (AUDIT_NLGRP_READLOG - 1U);
    // NOLINTNEXTLINE(*-reinterpret-cast): that is how the socket API takes addresses
    if (::bind(fd.get(), reinterpret_cast<const sockaddr*>(&address), sizeof address) != 0) {
        return common::fail_errno(); // EPERM without CAP_AUDIT_READ
    }
    return AuditWatch{std::move(fd)};
}

namespace {

proto::FactEntry watched(bool yes) {
    return {.item = "", .key = "watched", .number = yes ? 1.0 : 0.0, .text = ""};
}

std::uint64_t now_ns() {
    return static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::nanoseconds>(
                                          std::chrono::steady_clock::now().time_since_epoch())
                                          .count());
}

} // namespace

model::Batch audit_unwatched() {
    model::Batch batch;
    batch.facts.push_back({.name = "audit", .read_ns = now_ns(), .entries = {watched(false)}});
    return batch;
}

void follow_audit(const AuditWatch& watch, const std::function<void(model::Batch)>& sink,
                  const std::stop_token& stop) {
    std::map<std::string, double> counts; // sorted, so the facts come in the same order each time
    model::Pulses pulses;
    bool changed = true; // so that the city learns at once that the log is watched
    auto due = std::chrono::steady_clock::now();
    // A record has at most 8970 bytes (MAX_AUDIT_MESSAGE_LENGTH in libaudit).
    std::vector<char> buffer(std::size_t{16} * 1024);
    // What came while no server listened is old news: a city starts with what happens from now on.
    while (::recv(watch.fd(), buffer.data(), buffer.size(), MSG_DONTWAIT) >= 0 ||
           errno == ENOBUFS) {
    }
    while (!stop.stop_requested()) {
        pollfd ready{.fd = watch.fd(), .events = POLLIN, .revents = 0};
        constexpr int kWakeMs = 250; // how soon a stop is noticed
        if (::poll(&ready, 1, kWakeMs) > 0) {
            for (;;) {
                const ssize_t length =
                    ::recv(watch.fd(), buffer.data(), buffer.size(), MSG_DONTWAIT);
                if (length < 0) {
                    if (errno == ENOBUFS) {
                        ++pulses.lost; // the kernel dropped records because we were slow
                        changed = true;
                        continue;
                    }
                    break; // EAGAIN: all read
                }
                if (static_cast<std::size_t>(length) < sizeof(nlmsghdr)) {
                    continue;
                }
                nlmsghdr header{};
                std::memcpy(&header, buffer.data(), sizeof header);
                // The text follows the header; older kernels set nlmsg_len wrongly, so the length
                // that was received counts. It may end with NUL bytes.
                std::string_view text{buffer.data() + sizeof header, // NOLINT(*-pointer-arithmetic)
                                      static_cast<std::size_t>(length) - sizeof header};
                text = text.substr(0, text.find('\0'));
                counts[audit_type_name(header.nlmsg_type)] += 1;
                changed = true;
                if (header.nlmsg_type == AUDIT_AVC || header.nlmsg_type == AUDIT_USER_AVC) {
                    auto denial = parse_denial(text, header.nlmsg_type == AUDIT_USER_AVC);
                    if (denial && pulses.denials.size() < kMaxDenials) {
                        pulses.denials.push_back(std::move(*denial));
                    } else if (denial) {
                        ++pulses.lost;
                    }
                }
            }
        }
        const auto now = std::chrono::steady_clock::now();
        if (changed && now >= due) {
            model::Batch batch;
            proto::Facts facts{.name = "audit", .read_ns = now_ns(), .entries = {watched(true)}};
            for (const auto& [type, count] : counts) {
                facts.entries.push_back({.item = type,
                                         .key = "records",
                                         .number = count,
                                         .text = "",
                                         .unit = proto::FactUnit::None,
                                         .counter = true});
            }
            batch.facts.push_back(std::move(facts));
            batch.pulses = std::exchange(pulses, {});
            sink(std::move(batch));
            changed = false;
            due = now + std::chrono::seconds{1};
        }
    }
}

} // namespace procpolis::sources
