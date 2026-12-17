# 2. Split the collector into a privileged sensor and an unprivileged server

- Date: 2026-12-15
- Status: Accepted. [ADR 0018](0018-sensor-link.md) amends it: the sensor accepts no messages at all, and the server can open no files.

## Context

The inventory decides that the collector is a privileged daemon and the browser is unprivileged.
But the collector also runs the HTTP and WebSocket server. Network-facing parsing code would then
run with `CAP_SYS_PTRACE`, `CAP_DAC_READ_SEARCH`, `CAP_BPF` and `CAP_PERFMON`, which together are
as good as root. One parsing bug in that code would hand the whole machine to an attacker.

Dropping privileges after setup is not enough: reading other users' `/proc/PID/fd`, `maps` and
`io` needs `CAP_SYS_PTRACE` on every poll, not only at startup. For `fd` that is not even enough:
the directory belongs to the process's user with mode 0500, so listing it also needs
`CAP_DAC_READ_SEARCH` (measured, see ADR 0012).

## Decision

Two binaries, two processes:

- **`procpolis-sensor`** (privileged): all data sources and their change detection. No network
  sockets. Runs as a systemd unit with a user of its own (ADR 0019), only the capabilities the current
  milestone needs (as `AmbientCapabilities`), and systemd hardening. It does not link Boost.Beast
  or any HTTP code.
- **`procpolis-server`** (unprivileged): world model, 30 Hz tick, client sessions, static files,
  recorder. No capabilities, `NoNewPrivileges`, `PR_SET_DUMPABLE=0`, Landlock (read `web/`,
  write `recordings/`), seccomp allow-list.
- They talk over a Unix stream socket in `/run/procpolis/`. The sensor accepts one peer and checks
  its uid with `SO_PEERCRED`. Messages are size-prefixed FlatBuffers (ADR 0004), verified on receipt.
  The sensor accepts only a minimal message set from the server (subscribe, resync).

Timing: M0 to M2 need no privilege, so they run one unprivileged `procpolis-server` with in-process
sources behind the same `EventSink` interface. M3 introduces the sensor and moves all sources into
it. From then on the server never reads system data itself.

## Alternatives considered

- **One process with minimal capabilities**: simplest, but network parsing runs privileged.
- **One process that drops privileges after setup**: loses continuous access to other users'
  `/proc` entries, so socket owners, open files and IPC links would disappear.
- **One binary, OpenSSH-style fork and socketpair**: one start command, but the privileged image
  contains all the network code, and the server cannot be restarted without restarting the
  privileged part.

## Consequences

- A second binary and an IPC link to build and test.
- The server can be restarted, debugged and iterated on without sudo.
- The threat model is easy to state: compromising the server gives the attacker the stream it
  already shows, not the sensor's capabilities.
- Landlock becomes meaningful only after M3, once the server reads no system files itself.
