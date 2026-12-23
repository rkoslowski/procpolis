# 29. Compounds: containers found through conmon, judged in the browser

- Date: 2026-12-20
- Status: Accepted. Builds on [ADR 0015](0015-facts.md) (facts) and [ADR 0028](0028-fewer-stronger-rows.md) (track R2).
  Amended by [ADR 0034](0034-flatpak-and-images-as-summaries.md): installed apps and images get buildings, running or not.
  Amended by [ADR 0035](0035-a-center-on-the-spree.md): compounds stand at the container terminal, without walls and lamps

## Context

Track R2 gives every container, toolbox, distrobox, Flatpak app and virtual machine a walled compound. The sensor
already knows each process's namespaces and control group, so it knows *that* something is a container
(`libpod-<id>.scope`). It doesn't know *what* the container is: its name, its image, whether it is privileged, which
host folders it sees. The obvious source is Podman's API, but the rootless Podman socket belongs to the user, it starts
Podman on demand, and the sensor takes no input from anyone (ADR 0018). It should not talk to services at all.

## Decision

**conmon tells where the files are.** Every running Podman container has a conmon process watching it. Its command line
names the container's ID (`-c`), name (`-n`), its OCI bundle (`-b`), and in the arguments of Podman's exit command the
storage (`--root`, `--runroot`, `--storage-driver`). The fact reader "containers" walks `/proc` for processes called
`conmon`, skips the extra conmons of `podman exec`, and reads two files:

- the bundle's `config.json` (the OCI runtime spec): privileged or not, namespaces of its own, the user mapping, the
  number of capabilities, seccomp, the SELinux label, and the host folders it binds in (without `/dev`, `/proc`, `/sys`
  and Podman's own files). Distrobox shows itself by binding `distrobox-init`, toolbox by `toolbox init-container`.
- the storage's `containers.json` (and `volatile-containers.json`, for containers started with `--rm`), for the name of
  the image.

A namespace with a path in `config.json` is not the host's: Podman makes the network namespace of a rootless container
itself (`/run/user/1000/netns/...`) and names it. Only a path in `/proc` joins another process's namespace (a pod).
pasta and slirp4netns name the same path on their command line, which tells how the container reaches the network and
which ports pasta forwards from the host.

The storage's `layers.json` (and `volatile-layers.json`) links each layer to its parent. Followed down from the
container's own layer, it gives how many layers of the image lie below and their size; the container's own layer is
where its writes go.

A Quadlet (a container declared as a systemd unit) runs with `--cgroups=split`: conmon is in the unit's service, the
container in `libpod-payload-<id>` below it. A service is only taken for a Quadlet if the unit that Quadlet's generator
wrote (`/run/systemd/generator/` or `/run/user/<uid>/systemd/generator/`, the latter with the owner rule) names a
`.container`, `.kube` or `.pod` file as `SourcePath=`: conmon also runs in services that merely started Podman.

**Only files of the conmon's owner are read** (`SystemRoot::read_owned`: a regular file, not a symlink in the last place,
owned by the process's real user, at most 1 MiB). Anyone can start a process called conmon with any arguments. Without
the rule, the privileged sensor would read root-only files for them; with it, nobody learns from the sensor what they
couldn't read themselves.

**Boost.JSON, compiled into one file.** Both files are JSON written by the container's owner, so they are hostile input
to privileged code. Boost.JSON comes with the Boost we already use, is well tested and has a depth limit (set to 16).
It is compiled into `containers.cpp` through `boost/json/src.hpp`, because the host has no `libboost_json.so`.
Alternative: a JSON parser of our own, more code to get right in the most sensitive place.

**Facts, no schema change.** Each container is an item of the group "containers", keyed by its full ID. The browser
matches the ID against the control groups of processes to find who lives in the compound.

**The judgment is made in the browser**, as for the safety check (ADR 0017): `web/src/store/containers.ts` splits what a
container reaches into ways out (privileged; root of the host inside; the host's file system or the home of the person who
started it, writable) and what it only shares (the host's network or process list, the desktop session, no seccomp).
A compound with a way out is red, and the safety check no longer calls its processes sandboxed.

**Flatpak apps the same way.** The desktop starts each app in a scope `app-flatpak-<app>-<n>.scope`, and Flatpak puts
`/.flatpak-info` into its sandbox: the app ID, the runtime, and what it was granted (`[Context]`: shared, sockets,
devices, filesystems; the bus names it may talk to or own). The reader "flatpak apps" reads it as one process of each
scope sees it, through `/proc/PID/root` (opened with `openat` from `/proc/PID`, since `RESOLVE_IN_ROOT` refuses magic
links), with the same owner rule. bwrap, which builds the sandbox, is in the scope too but sees the host's files, so it
is skipped. The environment section is never read. Ways out of an app: `host` or the home folder writable,
`org.freedesktop.Flatpak` on the session bus (it starts programs outside), the whole session bus unfiltered.

**A quarter "Compounds"**, east of the City gates, with the containers, the Flatpak apps and the sandboxes that used to
be in the town hall. Processes of a compound are not repeated as a sandbox; their home is the compound, so choosing one
in a list flies there. The guest house block "From elsewhere" keeps only processes that belong to no known compound
(a program in a folder the city doesn't show, a container of another kind).

## Consequences

- Only running containers appear: a stopped one has no conmon. That is the city's rule anyway (it shows what runs).
- Labels and the state of stopped containers live in Podman's database (SQLite or BoltDB); they are not read.
- Docker, LXC and others are not recognized; their processes stay plain sandboxes.
- Host folders contain paths of the person's home. They reach the browser like file names do, and recordings carry them
  like any path (redaction in M6).
- Installed apps that don't run are not shown, as with stopped containers.
- Virtual machines are found in the fd walk: a descriptor `anon_inode:kvm-vm` per machine, `anon_inode:kvm-vcpu:N` per
  virtual processor (two counters at the end of `Activity`). Their compound is the QEMU process, named after its
  `-name`; libvirt is not asked.
