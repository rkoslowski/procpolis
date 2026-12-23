# 27. The sensor reads a copy of the audit log, with CAP_AUDIT_READ as its only new right

- Date: 2026-12-18
- Status: Accepted. Adds a right to [ADR 0019](0019-the-view-of-pid-1.md); denials are pulses as in
  [ADR 0021](0021-pulses.md).

## Context

SELinux decides about every access, but the city only sees its decisions when something is refused. The kernel writes each
refusal as an `AVC` record into its **audit log**, and programs that enforce SELinux themselves, such as the message bus,
report theirs as `USER_AVC` records. The same log carries logins, changes of rules and much more.

The log comes out through a netlink socket (`NETLINK_AUDIT`). The audit daemon gets the records as unicast, and only one
process can do that. Since Linux 3.16, any number of readers can also join the multicast group `AUDIT_NLGRP_READLOG` and
get a copy of each record. Joining needs `CAP_AUDIT_READ`; reading from a socket that has joined needs no right. Copies reach
only sockets in the system's own network namespace (a socket in a container's namespace opens, but stays silent), and
nothing works when the kernel was started with `audit=0`. The sensor's unit keeps the system's network for that reason.

Track T1 has four more rows that need rights: the firewall (`CAP_NET_ADMIN`), seccomp filter dumps and the list of all eBPF
programs (`CAP_SYS_ADMIN`), and the audit rules loaded in the kernel (`CAP_AUDIT_CONTROL`). **The user decided on
2026-12-18 that the sensor gets only `CAP_AUDIT_READ`.** `CAP_SYS_ADMIN` would be close to root, and `CAP_NET_ADMIN` lets its
holder change the firewall it was only meant to read.

## Decision

**The sensor joins the read-only group once, before anyone connects, and gives the right up** with `CAP_BPF` and
`CAP_PERFMON` (`ask_kernel()` in the sensor). The open socket keeps receiving. It never sends a message to the audit
subsystem, so it can't change rules or switch auditing on or off. Alternative: reading `/var/log/audit/audit.log`, which
needs root's files, lags behind and doesn't exist without the audit daemon.

**A thread reads the socket**, as for the other kernel sources. It counts records per type and parses `AVC` and `USER_AVC`
records into **denials**: who asked (process, its name, its SELinux context), for what (target context, class, file or name)
and whether it was refused or only noted because the domain is permissive. Values that the kernel writes in hex, because
they contain spaces or other bytes, are decoded; all of them stay bytes.

**Denials are pulses**, like program starts: something that happened, not a state. They travel in `Pulses.denials`
(`AccessDenial` on the wire), at most 1,000 per second; the rest are counted as lost. Record counts are counters in the facts
group `audit`, with a fact `watched` that says whether the log is read at all. Without it, no denials would look the same as
nothing refused.

**The city places them in the citadel**: an audit office with one building per type of record, and one building per broken
rule (domain type, target type, class) since the page was opened, red when refused, blue when only noted.

**Tests**: the parser has unit tests with hostile input and a fuzz target. The real path runs in the eBPF test machine
(`tests/bpf/audit_test.cpp`): a process that opened the log and then gave up root still receives a `USER_AVC` that another
reports. The service test can't do that: vng starts systemd with `audit=off`, and in the container the log doesn't exist. It
checks that the sensor says so.

## Consequences

- The four rows that need other rights stay open in `docs/scope.md`, each with the right it waits for. eBPF programs that a
  process holds open can still be found through its file descriptors, without a new right.
- A denial names a process and a file. Like command lines, they reach only whoever holds the token, and recordings.
- Inside a container, or with `audit=0`, the city says that it can't see denials.
- The audit daemon is not affected: it still gets every record.
- AppArmor writes its denials as records of the same type (2026-12-23, seen on Ubuntu 26.04). They become the same event:
  the profile stands for who asked, the path or the right for what it asked for. Nothing in the protocol changed.
