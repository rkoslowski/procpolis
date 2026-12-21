#pragma once

#include <procpolis/model/observation.hpp>
#include <procpolis/proto/messages.hpp>
#include <procpolis/sources/system_root.hpp>

#include <chrono>
#include <cstddef>
#include <functional>
#include <span>
#include <stop_token>
#include <string_view>
#include <vector>

// The sockets of the system, from sock_diag (ADR 0025): the netlink family that `ss` uses. The
// parsers take what the kernel answered, so tests and the fuzzer can feed them anything.

namespace procpolis::sources {

/// Appends the TCP or UDP sockets in an answer. Those without an inode belong to no process any
/// more (TCP waits a while after closing) and are left out.
void parse_inet_sockets(std::span<const std::byte> answer, proto::SocketKind kind,
                        std::vector<proto::SocketInfo>& sockets);

/// Appends the Unix sockets in an answer.
void parse_unix_sockets(std::span<const std::byte> answer, std::vector<proto::SocketInfo>& sockets);

/// All sockets of the network namespace. A kind that the kernel can't list is left out.
[[nodiscard]] std::vector<proto::SocketInfo> read_sockets(const SystemRoot& root);

/// /proc/net/netlink: who talks to the kernel, and about what. Not the kernel's own ends. The
/// alternative, sock_diag, would make the kernel load a module just to be asked.
void parse_netlink_sockets(std::string_view text, std::vector<proto::SocketInfo>& sockets);

/// Reads them now and then again and again, until a stop is requested. Blocks.
void follow_sockets(const SystemRoot& root, std::chrono::milliseconds interval,
                    const std::function<void(model::Batch)>& sink, const std::stop_token& stop);

} // namespace procpolis::sources
