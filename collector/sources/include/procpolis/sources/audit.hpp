#pragma once

#include <procpolis/common/result.hpp>
#include <procpolis/common/unique_fd.hpp>
#include <procpolis/model/observation.hpp>

#include <cstdint>
#include <functional>
#include <optional>
#include <stop_token>
#include <string>
#include <string_view>

namespace procpolis::sources {

/// The denial in the text of an audit record of type AVC (the kernel's) or USER_AVC (a program's,
/// such as the message bus). Nothing if it is no denial: also not for "granted", which a policy
/// can ask to log as well. `pid` is that of who was refused; `process` stays 0. AppArmor's denials
/// come in the same records: there, `source` is the profile and `target` the path or the right.
[[nodiscard]] std::optional<proto::Denial> parse_denial(std::string_view text, bool from_program);

/// The name of an audit record type, such as "AVC" or "SYSCALL", or its number for others.
[[nodiscard]] std::string audit_type_name(std::uint16_t type);

/// A netlink socket to which the kernel copies every audit record: the group for readers, which
/// auditd and journald use as well. Opening it needs CAP_AUDIT_READ; reading from it later doesn't,
/// so the sensor gives the right up at once (ADR 0027).
class AuditWatch {
public:
    [[nodiscard]] static common::Result<AuditWatch> open();

    [[nodiscard]] int fd() const { return fd_.get(); }

private:
    explicit AuditWatch(common::UniqueFd fd) : fd_{std::move(fd)} {}

    common::UniqueFd fd_;
};

/// What the sensor says if it may not read the audit log: the facts group "audit" with "watched" 0.
/// Without it, a city without denials would look like one where nothing was refused.
[[nodiscard]] model::Batch audit_unwatched();

/// Reads records until a stop is requested. Sends the denials as pulses, and how many records of
/// each type came as the facts group "audit", with "watched" 1, at once and then at most once a
/// second. Blocks.
void follow_audit(const AuditWatch& watch, const std::function<void(model::Batch)>& sink,
                  const std::stop_token& stop);

} // namespace procpolis::sources
