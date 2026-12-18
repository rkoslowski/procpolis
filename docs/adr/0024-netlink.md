# 24. The sensor asks the kernel about the network over netlink

- Date: 2026-12-18
- Status: Accepted. Amends [ADR 0019](0019-the-view-of-pid-1.md) (the unit had no network at all); the results travel as facts ([ADR 0015](0015-facts.md)).

## Context

M5 brings the network into the city: interfaces, addresses, routes, routing rules and neighbors now, sockets and their owners next.
Linux tells about all of them over **netlink**: a socket of the family `AF_NETLINK` whose other end is the kernel. A question is a
small header and a struct; the answer is a series of messages, each a struct and a list of attributes (type, length, value). New
attributes can be added without breaking old programs, which is why `ip` and `ss` use it and the old `ioctl` calls are frozen.

Two things stood in the way. The sensor's unit had `PrivateNetwork=yes`, so it lived in a network namespace of its own and saw
only an empty loopback interface. And it had `RestrictAddressFamilies=AF_UNIX`, so it could not open a netlink socket at all.

## Decision

**Our own code for netlink**, about 150 lines (`collector/sources/src/netlink.cpp`): one `Netlink` class that owns the socket (RAII),
sends one request with `NLM_F_DUMP` and collects the answers until `NLMSG_DONE`; and two functions that split bytes into messages and
attributes, checking every length against what is left. The parsers (`network.cpp`) take those bytes, so tests build messages by
hand, including broken ones, and a fuzz target (`tests/fuzz/netlink.cpp`) feeds them anything.

**Five groups of facts**, asked for every second: interfaces (kind, state, largest packet, hardware address, traffic counters from
`IFLA_STATS64`), addresses, routes (without the table `local`, which only repeats the own addresses, and without cached ones),
routing rules, and neighbors (without the made-up entries for multicast and loopback). One question takes some microseconds.
They are a reader list of their own, `network_facts()`, because they don't read files under the root: tests can't point them at
fixtures, and a test with a real socket on the loopback interface stands in for that.

**The unit**: `PrivateNetwork=no` and `RestrictAddressFamilies=AF_UNIX AF_NETLINK`, plus `IPAddressDeny=any`.
- Still no `AF_INET` or `AF_INET6` socket: the sensor can't send or receive a single packet. `IPAddressDeny=any` would stop it even
  if that changed.
- Netlink can also *change* the network (add a route, delete an address). The kernel allows that only with `CAP_NET_ADMIN`, which
  the sensor never had. Reading needs no right at all, which is also why the unprivileged sensor of `just run` sees the same.
- It is the namespace of the system now, not a private one. That is the point: a namespace of its own has a network of its own.

## Alternatives considered

| Option | Why not |
| --- | --- |
| **libmnl** | Does the same in a few calls, but is a dependency for 150 lines, and hides exactly what there is to learn here |
| **libnl** | A large API with caches and objects for every kind of route; much more than reading needs |
| **Text in `/proc/net`** (`dev`, `route`, `arp`, `if_inet6`) | IPv4 routes only, no rules, no kinds of interfaces, hex text to parse; `ss` and `ip` left it behind for these reasons |
| **`setns()` into the network of PID 1**, keeping `PrivateNetwork=yes` | Needs `CAP_SYS_ADMIN`, by far the strongest right there is |
| **Keep one socket open** instead of one per question | Saves microseconds; a socket per question can't be left in a broken state by an earlier answer |

## Consequences

- The privileged sensor can now ask the kernel about everything netlink offers, also audit and sock_diag; what it may change is
  still bounded by its capabilities. PR 2 of M5 uses sock_diag for sockets.
- Names of interfaces are chosen by whoever creates them (containers, VPNs). They travel as untrusted text like file names.
- Addresses, routes and neighbors are details of a real network. They reach only the person who holds the token, and recordings of
  a real machine stay out of git (ADR 0009). The redaction tool (M6) must reduce them before any recording is shared.
