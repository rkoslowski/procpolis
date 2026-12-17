# 12. Dev environment: build in a Fedora 44 distrobox, run on the host

- Date: 2026-12-15
- Status: Accepted

## Context

The development machine runs Fedora Bluefin 44: image-based, SELinux enforcing, with VS Code
on the host. The host must stay untouched. But a container is a poor place to *run* the collector:

- Inside a distrobox, `/` is the container's own root filesystem; Bluefin's root is at `/run/host`.
  A collector there would show the container's `/usr`, not Bluefin's.
- A rootless container's root is not host root: no eBPF, no access to other users' `/proc` entries.
- SELinux stops systemd from running binaries labeled `user_home_t`.

## Decision

- **Build in a Fedora 44 distrobox named `procpolis`**, created from the image of ADR 0007 with
  `containers/distrobox.ini`. `just devbox` builds the image and (re)creates the box, rootless.
- **Run on the host.** Binaries built in the box run on Bluefin 44 (same Fedora release, and
  libstdc++ is linked statically).
- `just` recipes work from both sides: on the host, build and test recipes enter the box
  themselves (`distrobox enter procpolis -- …`); run recipes stay on the host.
- **Editor**: VS Code on the host; the clangd extension calls `tools/dev/clangd`, which runs clangd
  in the box. Paths match because the home directory is shared.
- **Unprivileged runs (M0 to M2)**: straight from the build directory on the host.
- **Privileged runs (from M3)**: `just sensor-up` installs the sensor to `/usr/local/libexec/procpolis/`
  with `sudo install -Z` (label `usr_t`) and starts it as a transient unit with `systemd-run`:
  `DynamicUser=yes`, only the milestone's `AmbientCapabilities`, `NoNewPrivileges`,
  `ProtectSystem=strict`, `ProtectHome=read-only`, `PrivateTmp`, `RuntimeDirectory=procpolis`,
  `MemoryMax=512M`, `CPUQuota=50%`. These properties later become `deploy/systemd/procpolis-sensor.service`.
  (Since M3 they are in that file. [ADR 0019](0019-the-view-of-pid-1.md) says what changed, such as the user.)
- A **demo VM** with Secure Boot (lockdown=integrity) is set up in M6 for public recordings and
  for testing under lockdown; the host runs with Secure Boot off (lockdown=none).

## Alternatives considered

- **Toolbox**: equivalent, but distrobox has declarative `assemble` files.
- **VS Code Dev Containers**: Bluefin-dx's default path, but it moves VS Code's server (and
  Claude Code) into the container, and the collector still has to run on the host.
- **A rootful distrobox**: convenient for privileged runs, but runs the whole toolchain as real
  root with SELinux confinement off.
- **Doing all privileged work in a VM**: safest, slower loop, and not the real system.

## Consequences

- Two places to think about: build in the box, run on the host. The justfile hides most of it.
- A newer box must not outpace the host's Fedora release; both move to 45 together.
- The privileged path is proven by a spike in M0, long before M3 depends on it.

## Spike result (2026-12-15)

`just spike-priv` ran a test binary as a transient unit on Bluefin 44 with SELinux enforcing, with
`DynamicUser`, `NoNewPrivileges` and the file system protections above:

| Ambient capabilities | List `/proc/1/fd` | Read its links |
| --- | --- | --- |
| none | denied | – |
| `CAP_SYS_PTRACE` | denied | – |
| `CAP_DAC_READ_SEARCH` | 376 entries | 0 of 376 |
| both | 376 entries | 376 of 376 |

- The path works, and the M3 sensor needs both capabilities (ADR 0002).
- The default label under `/usr/local/libexec` is `usr_t`, not `bin_t`. The policy moves both from
  `init_t` to `unconfined_service_t`, so SELinux does not block the sensor, but does not confine
  it either. Confinement comes from the unit's own restrictions until there is a policy module.
