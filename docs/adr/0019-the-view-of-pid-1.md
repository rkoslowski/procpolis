# 19. The privileged sensor looks with the eyes of PID 1

- Date: 2026-12-16
- Status: Accepted. Completes [ADR 0018](0018-sensor-link.md) and [ADR 0012](0012-dev-environment.md).

## Context

The sensor needs rights: without them, 367 of 567 processes hide their open files and their I/O, and 61 hide their
program. systemd can give them to a service whose user exists only while it runs (`DynamicUser`). But
such a service also gets mounts of its own: `/tmp` is an empty folder and every filesystem is read-only. For most services
that is protection that nobody notices. This one would report it as the state of the system, and the city would be wrong.

## Decision

**`--view-of PID`**: the first thing the sensor does is `chroot("/proc/PID/root")`, with PID 1 in the service. That
link leads to the files as the other process has them, past our own mounts. From then on every path means what it means
to PID 1: the chosen folders, `/proc` and `/sys`, the mount points, and the targets of symbolic links. The mount table
is read from `/proc/PID/mountinfo`. Right after that, the sensor gives up `CAP_SYS_CHROOT` for good.

**Three rights, one of them for a moment**: `CAP_SYS_PTRACE` (look into other users' processes),
`CAP_DAC_READ_SEARCH` (read what only root may read) and `CAP_SYS_CHROOT`. The plan had only the first two.

**The unit is a file** (`deploy/systemd/procpolis-sensor.service`), not a list of options for `systemd-run`. What is
tested during development is what would be installed later. `just sensor-up` copies it to `/run/systemd/system`, where it
is gone after a restart, with a second file that says for which user and which folders.

## Alternatives considered

- **Handing the directory `/proc/1/root` to every source**: no third right. But every absolute path in the sources would
  have to respect it, and the kernel still follows absolute symbolic links from our own root. The result would be
  almost right, which is worse than wrong.
- **`setns()` into the mounts of PID 1**: the same view, but it needs `CAP_SYS_ADMIN`, the most powerful right of all.
- **A unit without `DynamicUser` and with a fixed user**: no private mounts, so no problem. But it leaves a user behind, and
  gives up protections one by one just to see the files. It remains the way out if this one is ever closed.
- **Running as root**: simple, and then every mistake in a parser is a mistake of root that can also write.

## Consequences

- What the unit protects through mounts (`ProtectSystem`, `ProtectHome`, `PrivateTmp`) doesn't hold for the paths
  that the sensor opens. It can't write to the system because its user owns nothing and has no right to, but folders
  that everyone can write to, such as `/tmp`, are open to it.
- `CAP_SYS_PTRACE` allows more than looking: who holds it can take over a process of root. No option changes that. That is
  why the sensor has no network and takes no input, not even from the server.
- While the service runs, every program of the user it was started for can connect to it and see what it sees, also without
  the token.
- Linux has no finer right for "look into processes, but don't touch them". eBPF (M4) will need other rights, not fewer.
