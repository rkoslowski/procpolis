# 42. The server as a service of the user

- Date: 2026-12-24
- Status: Accepted. Completes [ADR 0018](0018-sensor-link.md)

## Context

The sensor can run as a service of the system. The server still needed a terminal, and ADR 0018 left the filter for its system calls to a
systemd unit.

## Decision

- **A unit for `systemctl --user`**, not one of the system: the city belongs to one person, the token is in their `$XDG_RUNTIME_DIR`, and
  nothing here needs root. `just server-up`, `just link` and `just server-down`.
- **It lives in `$XDG_RUNTIME_DIR` too**, program and page included, and is gone after logging out. Like the sensor, it is something to
  switch on, not an installation.
- **The unit throws away the standard output**, where the link is. Otherwise the token would be in the journal, which programs of the user and administrators can read.
  `just link` makes the link from the token file.
- **The unit adds the filter for system calls and the other settings that only need seccomp.** Files stay with Landlock, which
  the server switches on itself (ADR 0018), so they are closed however it is started.

## Alternatives considered

- **A system unit with `User=`**: more settings of systemd would work, but installing it needs root, and the token would have to reach the user.
- **`ProtectSystem=`, `PrivateTmp=` and others in the user's unit**: they need a user namespace, which some systems forbid, and forbid nothing
  that Landlock doesn't.
- **A filter in the program itself** (libseccomp): would also hold for `just run`, but it is a dependency and a list of system calls that we would have to
  maintain for each version of glibc. systemd maintains its groups.

## Consequences

- `just run` has no filter for system calls, only Landlock.
- A restart of the service makes a new token, so the page needs the new link (ADR 0006).
- `just service-test` starts the unit under the systemd of a made-up user, in the container only: in the test VM, nobody can log in.
