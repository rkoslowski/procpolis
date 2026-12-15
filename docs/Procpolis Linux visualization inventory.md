# Procpolis: Linux visualization inventory

Dec 13, 2026 · @Rouven

## About this inventory

This is the master list of everything a running Linux system exposes that Procpolis could visualize, before any filtering. The theme is decided (a city, see Decisions); the inventory itself stays theme-neutral so each item can be mapped onto the city as the design grows.

Each inventory table uses the same columns:

- **Item**: the Linux concept.
- **What it shows**: what you would actually see or learn from it.
- **Source**: where the data comes from (procfs, sysfs, netlink, D-Bus, eBPF, a syscall or library).
- **Needs**: `user` = readable unprivileged, `root` = needs root or capabilities, `eBPF` = needs a loaded eBPF program (CAP\_BPF + CAP\_PERFMON).
- **Effort**: S = an afternoon, M = a few days, L = a week or more.
- **Sec**: marked when the item has a clear security angle (attack surface, privilege, detection).

The target machine is Fedora Bluefin (image-based, GNOME on Wayland, SELinux enforcing, systemd, cgroup v2), so Fedora specifics are called out where they matter.

## Decisions and architecture direction

The theme, the stack and the data model are decided; the details below are open for the architecture plan.

| Decision | Choice | Reason |
| --- | --- | --- |
| Theme | A city: folders are districts, files are buildings, processes are inhabitants and traffic, the kernel is a guarded citadel | Most readable metaphor, richest mapping for security concepts. The reef may return later as a second skin. |
| Collector | C++20 (C++23 where the toolchain allows), privileged daemon | All kernel interfaces are native C APIs; main learning goal is modern C++ |
| Renderer | Three.js in the browser | Fastest route to a beautiful city (instancing, fog, bloom); shareable demo link |
| Transport | WebSocket, bound to localhost, token-protected | Browser-native; the stream exposes sensitive system data |
| Data model | Live-first and event-sourced from day one; no separate snapshot mode | One model for live view, initial sync, recording and replay |
| Kernel visibility | procfs, sysfs, netlink, D-Bus, eBPF via libbpf; no kernel modules | Full visibility without risking the machine or fighting module signing |
| Platform | Fedora Bluefin (image-based, SELinux enforcing, cgroup v2, GNOME on Wayland); development in toolbox or distrobox | The author's daily machine |
| Scope | 1 to 3 months to a strong first version; portfolio piece and deep C++ learning | Fits alongside thesis and work |

### Data path

1. **Sources** inside the collector: pollers (procfs, sysfs), netlink listeners, D-Bus clients, and later eBPF ring buffers.
2. **Change detection**: pollers compare each poll with the previous state and emit only changes (`process_started`, `file_resized`, `socket_closed`); event sources emit directly. Downstream cannot tell the difference.
3. **World model** in the collector: the authoritative state, updated only by applying events.
4. **Event stream**: every event gets a sequence number; high-frequency events (syscalls, packets, I/O) are aggregated per tick, around 30 Hz.
5. **Transport**: a binary, schema-defined protocol over WebSocket. A new client first receives the current state as a burst of events, then the live stream.
6. **Browser**: a client-side state store applies the same events and drives the Three.js scene.
7. **Recorder**: the event stream can be written to a file and replayed later, which gives demos, regression tests and a hosted portfolio demo that needs no live machine.

### Design principles

- **Stable entity IDs**: PIDs are reused by the kernel, so a process is identified by PID plus start time; a file by device plus inode (plus path for display). Every event refers to entities by stable ID.
- **Privilege separation**: only the collector holds root or capabilities. The browser is untrusted territory and treats every name and path as untrusted input.
- **Backpressure**: slow clients get coalesced updates, never an unbounded queue.
- **Scale**: plan for about 1 million files and thousands of threads from the start: level of detail, aggregation of small files into blocks at a distance, GPU instancing.
- **Swappable renderer**: the protocol schema is the contract; a native renderer or a Go agent for remote hosts can be added later without touching the collector's core.

### Open decisions for the architecture plan

- Serialization format: FlatBuffers, Cap'n Proto or Protobuf.
- C++ WebSocket library: uWebSockets, Boost.Beast, libwebsockets or IXWebSocket.
- Frontend stack: plain Three.js with TypeScript and Vite, or React Three Fiber.
- Build and dependencies: CMake with presets; vcpkg, Conan or distro packages.
- Repository host and CI: GitHub Actions or GitLab CI.
- Where the city layout (squarified treemap) is computed: collector or browser.
- Testing strategy: unit tests, recorded-stream replay tests, fuzzing of parsers.
- License.

## Language choice: C++ is a strong fit

C++20 is a good choice for both halves of Procpolis: the collector that reads the system and the renderer that draws it. How deep you can see into the kernel does not depend on the language. It depends on which kernel interfaces you use, and every one of them is reachable from C++.

### How kernel visibility actually works

- **procfs and sysfs** (`/proc`, `/sys`): plain files, readable from any language. This covers most of the inventory.
- **netlink**: a socket API for networking, sockets, process events, audit and hotplug. C-level API, natural in C++.
- **D-Bus**: systemd, logind, NetworkManager, polkit. `sd-bus` from libsystemd is a C library.
- **eBPF**: the way to see live kernel events (every exec, open, connect, syscall, SELinux decision). The small kernel-side programs are written in restricted C and compiled to BPF bytecode; the userspace loader is **libbpf**, a C library. `bpftool gen skeleton` produces headers that work directly in C++. This is the main reason C++ fits so well.
- **Kernel modules**: C (or Rust on new kernels). Avoid them: one bug crashes the machine, and Fedora with Secure Boot requires signed modules. eBPF gives the same visibility safely.

### Why C++ beats the alternatives here

| Language | Collector (system data, eBPF) | Renderer (100k+ objects, 3D) | Verdict |
| --- | --- | --- | --- |
| C++20 | libbpf, sd-bus, libselinux, netlink: all native | OpenGL/Vulkan, Dear ImGui, best ecosystem | Best all-round fit |
| Rust | Aya for eBPF, good netlink crates | wgpu or Bevy, good but younger | Strong, but you chose C++ to learn it |
| Go | cilium/ebpf is excellent | Weak for real-time 3D | Good for a remote collector agent later |
| Python | BCC for quick eBPF experiments | Too slow at this scale | Prototyping and scripting only |

### Recommended split

- **Collector daemon (C++20, privileged)**: reads procfs/sysfs, netlink, D-Bus, runs the eBPF programs. Needs root or capabilities.
- **Renderer (Three.js in the browser, unprivileged)**: receives the live event stream over a localhost WebSocket and draws the city.
- **eBPF programs (C)**: small, compiled at build time, loaded by the collector.
- **Optional later**: a Go agent that streams another machine's data (for example the netcup CoreOS server), and Python bindings for scripting.

The privilege split is not only cleaner, it is a security design decision worth showing in the portfolio: the part that draws untrusted data (file names, process names) never runs as root.

### Fedora Bluefin notes

- Develop inside a toolbox or distrobox container; the base image stays untouched.
- eBPF needs CAP\_BPF and CAP\_PERFMON (or root) and BTF, which Fedora kernels ship.
- With Secure Boot, Fedora typically runs kernel lockdown in integrity mode: reading and tracing stay allowed, writing into the kernel is blocked. Check `/sys/kernel/security/lockdown`.
- SELinux may deny the collector some reads; that is a learning opportunity, and the denials themselves are visualizable.

## The kernel as a guarded fortress

The kernel works best as a fortress (a citadel), not a prison: its walls keep processes out to protect everyone else. The prison metaphor fits the opposite direction, sandboxed processes kept in, so both can exist: the kernel is the citadel, and containers, Flatpak apps and seccomp-confined services are prisons or walled compounds in the world.

The metaphor is accurate, not just decorative. Processes run in ring 3 (outside the walls); the kernel runs in ring 0 (inside). The only way in is a system call, and x86\_64 Linux has roughly 450 of them, so the fortress has about 450 gates. Every request passes the same checkpoints in order:

1. **The gate itself**: the syscall entry. Each gate can show its live traffic rate.
2. **seccomp guard**: per-process filter; some processes are only allowed through a few gates.
3. **Classic permission check**: owner, group, mode bits (DAC).
4. **Capabilities check**: is this process carrying the right badge (CAP\_NET\_ADMIN, CAP\_SYS\_ADMIN, ...)?
5. **LSM checkpoint**: SELinux, Landlock, Yama, BPF-LSM. A denial here is a visible event: the request bounces off the wall.
6. **Inside**: the request reaches a wing of the citadel: VFS, the network stack, the memory manager, the scheduler, device drivers.

Other kernel concepts that map onto the citadel:

- **Kernel threads** (`kworker`, `ksoftirqd`, `rcu_*`, `kswapd`): the staff and guards who never leave.
- **Interrupts and softirqs**: alarm bells ringing from hardware.
- **Loaded modules**: annexes added to the building; unsigned or out-of-tree ones taint the kernel and could glow as suspicious.
- **eBPF programs**: sanctioned inspectors stationed inside, including Procpolis's own. Unknown eBPF programs are a real rootkit technique, so they deserve attention.
- **Lockdown, Secure Boot, module signing**: the outer moat and the seal on the gates.

In the reef theme the same structure becomes a deep trench or a hydrothermal vent at the bottom: everything depends on its energy, and nothing from above gets in without passing the pressure layers.

## Filesystem and storage

The ground the world is built on. A typical desktop has 500k to 1M files.

| Item | What it shows | Source | Needs | Effort | Sec |
| --- | --- | --- | --- | --- | --- |
| Directory tree | The whole hierarchy, FHS layout (`/usr`, `/etc`, `/var`, ...) | `std::filesystem`, `getdents64` | user (root for all) | S |  |
| File metadata | Size, owner, mode, timestamps, inode, link count | `statx` | user | S |  |
| File types | Regular, dir, symlink, FIFO, socket, char and block device | `statx` / `lstat` | user | S |  |
| Content type | ELF binary, script, library, text, image, archive | ELF header, libmagic | user | M |  |
| ELF hardening | PIE, RELRO, NX, stack canary, linked libraries (checksec-style) | ELF parsing | user | M | yes |
| Hard links | Several names for one inode | inode dedup | user | S |  |
| Symlinks | Where links point, broken links, `/bin` to `/usr/bin` | `readlink` | user | S |  |
| setuid / setgid / sticky | Binaries that run with elevated privileges | mode bits | user | S | yes |
| World-writable files and dirs | Anyone can modify them | mode bits | user | S | yes |
| File capabilities | Binaries granted specific capabilities (`ping`, ...) | `security.capability` xattr | user | S | yes |
| ACLs | Extra per-user permissions | `system.posix_acl_*` xattr | user | S | yes |
| Extended attributes | Arbitrary metadata on files | `listxattr` | user | S |  |
| Immutable / append-only flags | `chattr +i` files nobody can change | `FS_IOC_GETFLAGS` | user | S | yes |
| Sparse files | Files with holes (apparent vs real size) | `SEEK_HOLE` | user | S |  |
| Mount tree | Which filesystem is mounted where, mount options | `/proc/self/mountinfo` | user | S | yes |
| Filesystem types | btrfs, ext4, xfs, tmpfs, overlayfs, composefs, fuse, proc, sysfs, cgroup2 | mountinfo, `statfs` | user | S |  |
| Disk usage | Used and free space per filesystem | `statvfs` | user | S |  |
| Block devices | Disks, partitions, dm-crypt/LUKS, LVM, RAID, zram | `/sys/block` | user | M |  |
| btrfs subvolumes and snapshots | Fedora's default layout | btrfs ioctls | root | M |  |
| ostree / composefs deployments | Bluefin's image-based OS: read-only `/usr`, current and rollback deployments | `/sysroot`, `/ostree`, rpm-ostree | user | M | yes |
| Page cache residency | Which files currently live in RAM | `mincore`, `cachestat` (6.5+) | user | M |  |
| File change events | Files created, modified, deleted | inotify / fanotify | user / root | M | yes |
| Live file I/O | Which process reads or writes which file, right now | eBPF on VFS | eBPF | L | yes |
| File locks | Who holds locks on what | `/proc/locks` | user | S |  |
| Swap | Swap devices, zram (Fedora default) | `/proc/swaps` | user | S |  |
| Volatile dirs | `/tmp`, `/run`, `/dev/shm` as tmpfs | mountinfo | user | S | yes |
| Hidden files and dirs | Dotfiles, config clutter in `$HOME` | names | user | S |  |

## Processes, threads and scheduling

The inhabitants of the world. A desktop usually runs 300 to 600 processes and a few thousand threads.

| Item | What it shows | Source | Needs | Effort | Sec |
| --- | --- | --- | --- | --- | --- |
| Process list | Every PID, name, executable | `/proc/PID/stat`, `status`, `exe` | user | S |  |
| Process tree | Parent-child relations back to PID 1 | PPID in `stat` | user | S |  |
| Threads | Threads per process (TIDs) | `/proc/PID/task` | user | S |  |
| Command line, cwd, root | How it was started, where it works, its root dir | `cmdline`, `cwd`, `root` | user (root for others) | S |  |
| Environment | Variables a process got | `/proc/PID/environ` | own user / root | S | yes |
| State | Running, sleeping, uninterruptible (D), zombie, stopped, idle | `stat` | user | S |  |
| Zombies and orphans | Dead children not reaped; orphans adopted by PID 1 or a subreaper | `stat` | user | S |  |
| Sessions, process groups, TTY | Which terminal and job a process belongs to | `stat` | user | S |  |
| Credentials | Real, effective, saved UID/GID | `status` | user | S | yes |
| CPU usage | User and system time, live % | `stat` | user | S |  |
| Current CPU and affinity | Which core it runs on, which it may use | `stat`, `Cpus_allowed` | user | S |  |
| Scheduling class and priority | nice, EEVDF (normal), real-time, idle, sched\_ext | `sched_getattr`, `/proc/PID/sched` | user | M |  |
| Context switches | Voluntary vs forced switches | `status` | user | S |  |
| Wait channel | What a sleeping process is waiting for | `wchan`, `/proc/PID/stack` | user / root | M |  |
| I/O counters | Bytes read and written | `/proc/PID/io` | root for others | S |  |
| OOM score | Who the kernel would kill first under memory pressure | `oom_score`, `oom_score_adj` | user | S |  |
| Kernel threads | `kworker`, `ksoftirqd`, `kswapd`, ... (children of PID 2) | PPID 2 | user | S |  |
| ptrace relations | Who is debugging or tracing whom | `TracerPid` | user | S | yes |
| seccomp and NoNewPrivs | Whether a process is sandboxed | `Seccomp`, `NoNewPrivs` in `status` | user | S | yes |
| Lifecycle events live | fork, exec, exit as they happen | netlink proc connector / eBPF sched tracepoints | root / eBPF | M | yes |
| Exit codes and crashes | How processes die; core dumps | eBPF, systemd-coredump | eBPF / user | M | yes |
| Signals | Pending, blocked, caught; live signal delivery | `status`, eBPF `signal_generate` | user / eBPF | M |  |
| Syscalls live | What each process asks the kernel, per second | eBPF `raw_syscalls` | eBPF | L | yes |
| Delay accounting | Time spent waiting for CPU, I/O, memory | taskstats netlink | root | M |  |
| Run queue per CPU | Who is waiting to run on each core | `/proc/schedstat`, eBPF | user / eBPF | M |  |
| Deleted executables | Process still running a binary deleted from disk | `exe` ends with "(deleted)" | root | S | yes |

## Memory

The underground (city) or the water column (reef). This is also where the "every cell of memory" idea lives: physical pages can be shown down to the 4 KiB page.

| Item | What it shows | Source | Needs | Effort | Sec |
| --- | --- | --- | --- | --- | --- |
| System totals | Total, free, available, cached, buffers, kernel use | `/proc/meminfo` | user | S |  |
| Per-process usage | RSS, PSS, USS, swap per process | `status`, `smaps_rollup` | user (root for others) | S |  |
| Memory map | Regions per process: code, heap, stack, mmapped files, anonymous, vDSO | `/proc/PID/maps` | user (root for others) | S |  |
| Shared libraries | Which processes share `libc.so`, `libssl.so`, ... | maps cross-reference | user | M | yes |
| Region details | Per-region RSS, dirty, swapped, shared vs private | `/proc/PID/smaps` | user | M |  |
| Writable and executable regions | Memory that is both W and X, a classic injection sign | maps permissions | user | S | yes |
| memfd and anonymous files | Code running from memory-only files (fileless malware technique) | `fd` links `memfd:` | user | S | yes |
| Virtual to physical mapping | Which physical page backs each virtual page | `/proc/PID/pagemap` | root | L |  |
| Physical page map | Every physical page: free, file cache, anon, slab, kernel | `/proc/kpageflags`, `kpagecount` | root | L |  |
| Buddy allocator | Free memory blocks by size, fragmentation | `/proc/buddyinfo` | user | S |  |
| Zones and NUMA nodes | DMA, Normal, Movable zones; NUMA locality | `/proc/zoneinfo`, `/sys/devices/system/node` | user | M |  |
| Slab caches | Kernel object caches (inodes, dentries, task structs) | `/proc/slabinfo` | root | M |  |
| Huge pages and THP | Transparent huge pages in use | `meminfo`, `/sys/kernel/mm/transparent_hugepage` | user | S |  |
| KSM | Identical pages merged across processes | `/sys/kernel/mm/ksm` | user | S |  |
| Paging activity | Page faults, reclaim, swap in and out | `/proc/vmstat` | user | S |  |
| Page faults live | Which process faults on what | eBPF / perf | eBPF | L |  |
| zram and swap | Compressed RAM swap (Fedora default) | `/sys/block/zram0` | user | S |  |
| Memory pressure | How much time tasks stall on memory | `/proc/pressure/memory` | user | S |  |
| OOM kills | Who got killed and why; systemd-oomd decisions | kmsg, eBPF, journal | root / eBPF | M |  |
| Kernel memory | Page tables, kernel stacks, vmalloc, percpu | `meminfo` | user | S |  |

## systemd, services and boot

The government of the world. Nearly everything is reachable over D-Bus (`org.freedesktop.systemd1`) through `sd-bus`.

| Item | What it shows | Source | Needs | Effort | Sec |
| --- | --- | --- | --- | --- | --- |
| Units | Services, sockets, timers, mounts, paths, targets, slices, scopes, devices, swaps | systemd D-Bus | user | M |  |
| Unit states | active, inactive, failed, activating | systemd D-Bus | user | S |  |
| Dependency graph | Wants, Requires, After, Before, Conflicts | unit properties | user | M |  |
| Unit to process mapping | MainPID and the cgroup of each service | unit properties | user | S |  |
| Socket activation | Sockets waiting to wake a service on first connection | socket units | user | M |  |
| Timers | Scheduled jobs and their next trigger | timer units | user | S |  |
| User instance | Your own `systemd --user` units | user bus | user | S |  |
| Service sandboxing | ProtectSystem, PrivateTmp, NoNewPrivileges, CapabilityBoundingSet, SystemCallFilter | unit properties | user | M | yes |
| Security exposure score | `systemd-analyze security` style rating per service | computed from properties | user | M | yes |
| Drop-ins and generators | Where a unit's config really comes from | unit file paths | user | S |  |
| Podman Quadlets | Containers declared as systemd units | `/etc/containers/systemd`, generated units | user | S |  |
| logind sessions, seats, users | Who is logged in where | `org.freedesktop.login1` | user | S | yes |
| Other systemd daemons | resolved, oomd, timesyncd, homed, journald, udevd | their D-Bus APIs | user | M |  |
| Boot timeline | Firmware, loader, kernel, initrd, userspace; per-unit activation time | systemd timestamps | user | M |  |
| Boot entries and kernel cmdline | Which kernel booted with which options | `/proc/cmdline`, BLS entries | user | S | yes |
| Secure Boot state | Whether the boot chain is verified | efivars, `mokutil` data | user | S | yes |
| TPM measured boot | PCR values recorded during boot | `/sys/class/tpm` | root | M | yes |
| initramfs | What ran before the real root was mounted | `lsinitrd` | root | M |  |

## cgroups and resource control

The zoning plan. Fedora uses cgroup v2 only, mounted at `/sys/fs/cgroup`, and systemd organizes it into slices (`system.slice`, `user.slice`, `machine.slice`). This area overlaps directly with the thesis topic of resource management.

| Item | What it shows | Source | Needs | Effort | Sec |
| --- | --- | --- | --- | --- | --- |
| Hierarchy | The tree of slices, services, scopes | `/sys/fs/cgroup` | user | S |  |
| Membership | Which cgroup each process lives in | `/proc/PID/cgroup` | user | S |  |
| CPU | Usage, weight, quota (`cpu.max`), throttling | `cpu.stat`, `cpu.max` | user | S |  |
| Memory | Current, high, max, OOM events per group | `memory.current`, `memory.events` | user | S |  |
| I/O | Bytes and ops per device, limits | `io.stat`, `io.max` | user | S |  |
| PIDs | Process count and limit (fork-bomb protection) | `pids.current`, `pids.max` | user | S | yes |
| Pressure (PSI) | CPU, memory, I/O stall time per group | `*.pressure` | user | S |  |
| cpuset | Which cores and NUMA nodes a group may use | `cpuset.*` | user | S |  |
| Freezer | Frozen groups (paused apps) | `cgroup.freeze` | user | S |  |
| Device access | Device allow-lists, enforced via eBPF in v2 | attached cgroup BPF programs | root | M | yes |
| Attached cgroup BPF programs | Network and device filters bound to groups | bpf syscall | root | M | yes |

## Namespaces and containers

The walled compounds and prisons. A container is not a kernel object; it is a combination of namespaces, cgroups, a separate root filesystem and security restrictions. Showing that composition is one of the most educational parts of the project.

| Item | What it shows | Source | Needs | Effort | Sec |
| --- | --- | --- | --- | --- | --- |
| Namespace types | mnt, pid, net, ipc, uts, user, cgroup, time | `/proc/PID/ns/*` | user (root for others) | S | yes |
| Namespace groups | Which processes share which namespace (same inode) | ns inode numbers | user | S | yes |
| User namespace mappings | Container root mapped to an unprivileged host UID (rootless Podman) | `uid_map`, `gid_map` | user | S | yes |
| Podman containers | Running containers, images, status | libpod REST API over Unix socket | user | M |  |
| Image layers | overlayfs lower and upper layers | Podman storage, mountinfo | user | M |  |
| toolbox / distrobox | Bluefin's dev containers, sharing `$HOME` with the host | Podman API, labels | user | S | yes |
| Flatpak sandboxes | bubblewrap-isolated apps and their permissions | `/proc/PID/root/.flatpak-info`, Flatpak metadata | user | M | yes |
| Container networking | netavark bridges, pasta, veth pairs | netlink, Podman API | user | M |  |
| chroot and pivot\_root | Processes with a different root directory | `/proc/PID/root` | root | S | yes |
| Virtual machines | libvirt/KVM guests and their QEMU processes | libvirt API, `/dev/kvm` users | user | M |  |
| Escape surface | Privileged containers, host mounts, added capabilities | Podman inspect, `status` | user | M | yes |

## Security

Who may do what, and the guards that enforce it. Every row here has a security angle, so the Sec column is left out.

| Item | What it shows | Source | Needs | Effort |
| --- | --- | --- | --- | --- |
| Users and groups | Human users, system users, systemd dynamic users | `/etc/passwd`, `/etc/group`, userdb | user | S |
| Current and past logins | Who is logged in, login history | logind, wtmp / lastlog2 | user | S |
| Password hash algorithms | Which hash scheme accounts use (yescrypt on Fedora), never the hashes themselves | `/etc/shadow` prefix only | root | S |
| sudo and polkit rules | Who can become root, which actions are allowed without a password | sudoers, polkit rules | root | M |
| Process credentials | UID/GID per process, privilege changes over time | `status` | user | S |
| Process capabilities | Effective, permitted, bounding, ambient sets | `CapEff` etc. in `status` | user | S |
| SELinux mode and policy | Enforcing or permissive, loaded policy, booleans | libselinux, `/sys/fs/selinux` | user | M |
| SELinux process domains | The confinement label of each process (`unconfined_t`, `httpd_t`, ...) | `/proc/PID/attr/current` | user | S |
| SELinux file labels | The type label of every file | `security.selinux` xattr | user | S |
| SELinux denials live | AVC denials as they happen: who tried what and was stopped | audit netlink, journal | root | M |
| seccomp filters | Which syscalls a process may use | `Seccomp` field, filter dump via ptrace | user / root | M |
| Active LSMs | The stack of security modules (lockdown, capability, yama, selinux, bpf, landlock) | `/sys/kernel/security/lsm` | user | S |
| Yama ptrace scope | Whether processes may trace each other | `/proc/sys/kernel/yama/ptrace_scope` | user | S |
| Kernel lockdown | none, integrity, confidentiality | `/sys/kernel/security/lockdown` | user | S |
| Hardening sysctls | ASLR, `kptr_restrict`, `dmesg_restrict`, unprivileged BPF and user namespaces | `/proc/sys` | user | S |
| Audit subsystem | Audit rules and the event stream | audit netlink | root | M |
| Kernel keyrings | Session and user keyrings, trusted kernel keys | `/proc/keys`, keyctl | user | M |
| Module signing and IMA/EVM | Integrity enforcement for kernel code and files | sysfs, `/sys/kernel/security/ima` | root | M |
| Firewall | nftables / firewalld zones, rules, hit counters | libnftables (JSON), netlink | root | M |
| Listening attack surface | Services reachable from outside vs only localhost | sock\_diag (networking) | user | S |
| CPU vulnerability mitigations | Spectre, Meltdown, Retbleed status | `/sys/devices/system/cpu/vulnerabilities` | user | S |
| Portal permissions | Which apps may use camera, mic, screen, location | xdg permission store | user | M |
| Input device readers | Processes holding `/dev/input` open (keylogger check) | `fd` scan | root | S |
| Secret service | Count of stored secrets in the keyring, never their contents | Secret Service D-Bus | user | S |
| Loaded eBPF programs | All BPF programs and their attach points (rootkit check) | `bpf` syscall | root | M |

## Networking

Traffic, gates and the globe. Most of it comes from netlink: `rtnetlink` for interfaces and routes, `sock_diag` for sockets (what `ss` uses).

| Item | What it shows | Source | Needs | Effort | Sec |
| --- | --- | --- | --- | --- | --- |
| Interfaces | Physical NICs, loopback, Wi-Fi, bridges, veth, tun/tap, WireGuard, VLANs | rtnetlink | user | S |  |
| Addresses | IPv4/IPv6 per interface | rtnetlink | user | S |  |
| Routes and rules | Routing tables, policy routing, default gateway | rtnetlink | user | S |  |
| Neighbors | ARP / NDP table: devices on the local network | rtnetlink | user | S | yes |
| TCP/UDP sockets | Every socket, its state (LISTEN, ESTABLISHED, TIME\_WAIT) and addresses | sock\_diag | user | M | yes |
| Socket owner | Which process owns each socket | socket inode to `/proc/PID/fd` | root for all | M | yes |
| Exposure | Listening on `0.0.0.0` / `::` vs `127.0.0.1` | sock\_diag | user | S | yes |
| Connection health | RTT, congestion window, retransmits per connection | `tcp_info` via sock\_diag | user | M |  |
| Interface traffic | Bytes and packets per interface | `/sys/class/net/*/statistics` | user | S |  |
| Per-process traffic live | Bytes sent and received per process, per connection | eBPF (kprobes, cgroup skb) | eBPF | L | yes |
| Packet flow | Individual packets as particles (sampled) | AF\_PACKET, eBPF TC/XDP | root / eBPF | L | yes |
| DNS lookups | Which domains get resolved, by whom | systemd-resolved monitoring, eBPF | root | M | yes |
| GeoIP | Country and city of remote endpoints for the globe | MaxMind GeoLite2 database | user | S |  |
| Reverse DNS / ASN | Who owns the remote IP (Google, Cloudflare, ...) | DNS, ASN database | user | S | yes |
| Connection tracking | NAT and stateful firewall flow table | conntrack netlink | root | M | yes |
| Firewall hits | Which rules match traffic | nftables counters | root | M | yes |
| Wi-Fi and Bluetooth | Connection, signal strength, paired devices | NetworkManager D-Bus, nl80211, BlueZ | user | M | yes |
| VPN tunnels | WireGuard peers, handshakes | WireGuard netlink | root | M |  |
| Traffic control | Queues and shaping per interface | rtnetlink qdiscs | user | M |  |
| XDP and TC programs | eBPF programs filtering packets | bpf syscall | root | M | yes |
| Netlink sockets | Processes talking to the kernel over netlink | `/proc/net/netlink` | user | S |  |

## Inter-process communication (IPC)

The roads, pipes and postal service between inhabitants. Much of IPC can be reconstructed by matching inode numbers in `/proc/PID/fd`: two processes holding the same `pipe:[12345]` are connected.

| Item | What it shows | Source | Needs | Effort | Sec |
| --- | --- | --- | --- | --- | --- |
| Anonymous pipes | Shell pipelines (`a \| b`) as visible tubes | `fd` links `pipe:[inode]` | root for all | S |  |
| Named pipes (FIFOs) | Pipes living as files | file type | user | S |  |
| Unix domain sockets | Local client-server links (Wayland, D-Bus, Podman, systemd) | sock\_diag `UNIX_DIAG_PEER` | root for all | M | yes |
| D-Bus system bus | Services, well-known names, who owns them | sd-bus | user | M | yes |
| D-Bus session bus | Desktop app services | sd-bus | user | M |  |
| D-Bus messages live | Method calls and signals flying between services | `BecomeMonitor` | root (system) / user (session) | M | yes |
| System V IPC | Shared memory segments, semaphores, message queues | `/proc/sysvipc/*` | user | S |  |
| POSIX shared memory | Segments in `/dev/shm` | files | user | S | yes |
| POSIX message queues | Queues in `/dev/mqueue` | mount | user | S |  |
| memfd sharing | Memory passed between processes as fds | `fd` links | root | S | yes |
| Event fds | eventfd, signalfd, timerfd, epoll, inotify, pidfd usage | `/proc/PID/fdinfo` | root for all | S |  |
| fd passing | File descriptors sent over Unix sockets (SCM\_RIGHTS) | eBPF | eBPF | L | yes |
| Futexes | Threads waiting on locks | eBPF | eBPF | L |  |
| PipeWire graph | Audio and video streams between apps and devices | PipeWire API | user | M | yes |

## Kernel internals

The inside of the citadel. Some of this is static (what is loaded), some is live and needs eBPF.

| Item | What it shows | Source | Needs | Effort | Sec |
| --- | --- | --- | --- | --- | --- |
| Version and build config | Kernel release, enabled features | `uname`, `/boot/config-*`, `/proc/config.gz` | user | S |  |
| Loaded modules | Modules, dependencies, size, reference count, signed or not | `/proc/modules`, `/sys/module` | user | S | yes |
| Taint flags | Whether the kernel ran unsigned, out-of-tree or proprietary code, or oopsed | `/proc/sys/kernel/tainted` | user | S | yes |
| Syscall gates | The roughly 450 syscalls; live call rate per syscall and per process | syscall table, eBPF `raw_syscalls` | eBPF | M | yes |
| Interrupts | Hardware IRQs per CPU and device | `/proc/interrupts` | user | S |  |
| Softirqs | Deferred work: networking, timers, block I/O | `/proc/softirqs` | user | S |  |
| Kernel threads | Workers, reclaim, RCU, migration threads | PPID 2 | user | S |  |
| Workqueues | Queued kernel work items | eBPF workqueue tracepoints | eBPF | L |  |
| Scheduler | Run queues, migrations, load balancing | `/proc/schedstat`, eBPF `sched` tracepoints | user / eBPF | M |  |
| Timers | High-resolution timers armed in the kernel | `/proc/timer_list` | root | M |  |
| Kernel symbols | Function and data addresses (hidden from users by `kptr_restrict`) | `/proc/kallsyms` | root | S | yes |
| Loaded eBPF programs and maps | Who is running code inside the kernel | `bpf` syscall (`BPF_PROG_GET_NEXT_ID`) | root | M | yes |
| Tracing infrastructure | Available tracepoints, kprobes, ftrace | `/sys/kernel/tracing` | root | S |  |
| sysctl tunables | About 1,500 kernel knobs | `/proc/sys` | user | S | yes |
| Kernel log | Boot messages, driver messages, warnings | `/dev/kmsg` | user (unless `dmesg_restrict`) | S | yes |
| Crashes and oopses | Saved panic logs from earlier boots | `/sys/fs/pstore` | root | S | yes |
| Livepatches | Patches applied to the running kernel | `/sys/kernel/livepatch` | user | S | yes |
| Entropy and RNG | Random number generator state | `/proc/sys/kernel/random` | user | S | yes |
| Kernel memory use | Slab, page tables, stacks (see Memory) | `meminfo`, `slabinfo` | user / root | S |  |
| Loaded firmware | Firmware blobs for devices, fwupd updates | `/sys/firmware`, fwupd D-Bus | user | M | yes |

## Hardware and devices

The physical world underneath: power plants, terrain, weather. Almost all of it is in sysfs.

| Item | What it shows | Source | Needs | Effort | Sec |
| --- | --- | --- | --- | --- | --- |
| CPU topology | Sockets, cores, SMT threads, performance vs efficiency cores | `/sys/devices/system/cpu`, `/proc/cpuinfo` | user | S |  |
| CPU frequency and idle states | Clock speed and sleep states per core | cpufreq, cpuidle sysfs | user | S |  |
| CPU caches | L1/L2/L3 sizes and which cores share them | `cpu*/cache` | user | S |  |
| Hardware counters | Instructions per cycle, cache misses | `perf_event_open` | root | M |  |
| Temperatures and fans | Thermal sensors | hwmon `/sys/class/hwmon` | user | S |  |
| Power and battery | Charge, draw, AC state | `/sys/class/power_supply` | user | S |  |
| Energy use | CPU package energy (RAPL) | `/sys/class/powercap` | root | S |  |
| GPU | Device, driver, utilization, VRAM, per-process GPU use | DRM sysfs, `fdinfo` | user | M |  |
| PCI tree | Every PCI device and its driver | `/sys/bus/pci` | user | S |  |
| USB tree | Connected USB devices, hubs | `/sys/bus/usb` | user | S | yes |
| Hotplug events | Devices appearing and disappearing live (BadUSB detection) | udev netlink monitor (libudev) | user | M | yes |
| Device to driver to module | Which driver and module serve each device | sysfs links | user | S |  |
| Input devices | Keyboards, mice, touchpads | `/dev/input`, sysfs | user | S | yes |
| Camera and microphone | Devices and who is using them right now | `/dev/video*`, PipeWire | user | M | yes |
| Sound cards | Audio hardware | `/proc/asound` | user | S |  |
| Storage devices | Disk model, SMART health, NVMe namespaces | sysfs, NVMe ioctls | root | M |  |
| DMI / SMBIOS | Vendor, model, BIOS version | `/sys/class/dmi/id` | user | S |  |
| ACPI | Firmware tables and power events | `/sys/firmware/acpi` | root | M |  |
| IOMMU groups | DMA isolation between devices | `/sys/kernel/iommu_groups` | user | S | yes |
| Thunderbolt security | Whether external PCIe devices need authorization | `/sys/bus/thunderbolt` | user | S | yes |
| TPM | Presence and version of the security chip | `/sys/class/tpm` | user | S | yes |

## Time, logging and observability

The world's clock, weather and newspaper: global state that can drive lighting, ambience or a news ticker.

| Item | What it shows | Source | Needs | Effort | Sec |
| --- | --- | --- | --- | --- | --- |
| Uptime and load average | How long the system has run, how busy it is | `/proc/uptime`, `/proc/loadavg` | user | S |  |
| Pressure stall info | System-wide CPU, memory, I/O pressure | `/proc/pressure/*` | user | S |  |
| Clocks and time sync | System time, NTP sync state | timedated D-Bus, `adjtimex` | user | S | yes |
| Journal | All logs, filterable by unit, priority, process | sd-journal API | user (root for all) | M | yes |
| Journal live stream | New log lines as they arrive | sd-journal wait | user | M | yes |
| Scheduled jobs | systemd timers, cron, `at` | D-Bus, spool dirs | user | S | yes |
| Core dumps | Crashed programs and their stacks | coredumpctl / journal | user | S | yes |
| Package changes | rpm-ostree deployments, layered packages, Flatpak and Homebrew installs | rpm-ostree D-Bus, flatpak, brew | user | M | yes |

## Desktop and session layer

What a user actually sees on Bluefin: GNOME Shell on Wayland. Wayland deliberately hides other apps' windows from each other, so some items are hard by design.

| Item | What it shows | Source | Needs | Effort | Sec |
| --- | --- | --- | --- | --- | --- |
| Wayland clients | Which apps are connected to the compositor | Unix socket peers of `wayland-0` | root for all | M | yes |
| XWayland apps | Legacy X11 apps (they can still snoop on each other) | Xwayland process, X11 clients | user | M | yes |
| Windows and owners | Open windows mapped to processes | GNOME Shell extension or D-Bus | user | L |  |
| Desktop portals | Screen sharing, camera, file chooser requests and grants | xdg-desktop-portal D-Bus, permission store | user | M | yes |
| Flatpak apps | Installed apps and their declared permissions | Flatpak metadata | user | M | yes |
| Session services | GNOME services on the session bus | sd-bus | user | M |  |
| Media graph | PipeWire nodes: apps, mics, speakers, screen capture | PipeWire API | user | M | yes |
| Notifications | Notification traffic as events (not content) | session bus | user | M |  |

## Data source cheat sheet

Ten interfaces cover almost the whole inventory. Learning them is the real Linux education behind the project.

| Interface | Covers | C/C++ library | Privilege |
| --- | --- | --- | --- |
| procfs (`/proc`) | Processes, memory, IPC, kernel stats, sysctls | plain file reads | user, root for other users' details |
| sysfs (`/sys`) | Devices, cgroups, block, network stats, security | plain file reads | mostly user |
| Syscalls and ioctls | `statx`, `getxattr`, `mincore`, `cachestat`, inotify, fanotify | libc | user, fanotify needs root |
| rtnetlink | Interfaces, addresses, routes, neighbors | libmnl or libnl | user |
| sock\_diag | TCP, UDP, Unix sockets with states and peers | raw netlink | user, root for owners |
| Other netlink families | proc connector, audit, conntrack, nl80211, udev uevents, taskstats | libmnl, libaudit, libudev | mostly root |
| D-Bus | systemd, logind, resolved, NetworkManager, polkit, portals, session services | sd-bus (libsystemd) | user |
| sd-journal | Logs | libsystemd | user, root for all |
| eBPF | Live events: exec, file I/O, syscalls, network, LSM decisions, scheduler | libbpf + CO-RE skeletons | CAP\_BPF + CAP\_PERFMON |
| perf\_event\_open | Hardware counters, sampling | libc / libpfm | root or `perf_event_paranoid` |

Other libraries worth knowing: libselinux (labels and policy), libnftables (firewall as JSON), libmagic (file types), the libpod REST API (Podman), libvirt (VMs), libpipewire (media graph), MaxMind libmaxminddb (GeoIP).

**Privilege tiers for the collector**:

1. **Tier 0, unprivileged**: filesystem, own processes, most sysfs, D-Bus, sockets without owners. Enough for a first demo.
2. **Tier 1, root read**: all processes' fds, memory maps, IPC links, socket owners, audit, firewall.
3. **Tier 2, eBPF**: everything live. This is where the world starts moving in real time.

## First-cut prioritization (draft)

A starting proposal to argue with, not a decision. The idea is that each phase adds one layer of life to the world and one new kernel interface to learn.

1. **Phase 1, the skyline (Tier 0, already delivered as events)**: directory tree, file metadata and types, mounts and filesystem types, ostree/composefs layout, setuid and world-writable highlights. Interface learned: procfs, `statx`, mountinfo.
2. **Phase 2, inhabitants (Tier 0 to 1)**: process list and tree, threads, states, open files linking processes to buildings, kernel threads, systemd units with MainPID. Interfaces: procfs in depth, sd-bus.
3. **Phase 3, traffic (Tier 1)**: TCP/UDP/Unix sockets with owners, listening exposure, GeoIP globe zoom-out, pipes between processes. Interfaces: rtnetlink, sock\_diag.
4. **Phase 4, borders and zones (Tier 1)**: cgroup slices as zones, namespaces and Podman/toolbox/Flatpak compounds, credentials and capabilities, SELinux domains and file labels. Interfaces: cgroupfs, libselinux, Podman API.
5. **Phase 5, the living world (Tier 2)**: eBPF events for exec/exit, file I/O, connects, syscall gates of the kernel citadel, live SELinux denials. Interface: libbpf and CO-RE.
6. **Phase 6, deep layers (stretch)**: memory maps and shared-library tunnels, physical page map, D-Bus message traffic, hardware and hotplug, loaded modules and eBPF programs, journal ticker.

**Deliberately skipped or restricted**: environment variable contents, password hashes, keyring secrets, clipboard, notification text and decrypted TLS. They are privacy-sensitive and add no visual value. Lockdep and RCU internals are too abstract for a first version.

**Open questions for the next session**:

- [x] City, reef or both as skins: the city. The reef may become a second skin later.
- [x] Snapshot or stream: live-first and event-sourced from day one.
- [x] Renderer: Three.js in the browser, fed by the C++ collector over WebSocket.
- [ ] Which demo scenario should the first video show (attack chain, build storm, boot)?
