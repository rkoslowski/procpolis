# Scope: every inventory row and where it lands

This file places each of the 230 rows of [procpolis-inventory.md](procpolis-inventory.md) in exactly
one group. Move rows between groups here, with a reason; mark a row done when it lands.

| Group | Rows | Meaning |
| --- | --- | --- |
| Milestones | 104 | In M1 to M5, as a headline item or as a ride-along |
| Tracks | 108 | In one of seven tracks after M5 (T1 to T7), and before M6 |
| Out | 18 | Skipped, with a reason |

**Milestones, in order.** All data is collected before anything is published or polished (decided
2026-12-15; the public replay was part of M2 before):

| Milestone | Content |
| --- | --- |
| M1 | Live skyline: the filesystem, updated live, recordable |
| M2 | Vitals and citadel: system health, kernel and security facts |
| M3 | Inhabitants: processes, credentials, cgroups, namespaces; the privileged sensor |
| M4 | Build storm: program starts and exits live through eBPF |
| M5 | Traffic: interfaces, sockets, pipes |
| T1 to T7 | The seven tracks below: all other data |
| M6, last | Going public = v1: replay in the browser, redaction tool, demo VM recordings, hosted demo, the visual pass, the video |

**Ride-alongs** are rows that reuse an interface a milestone already parses (`statx`,
`/proc/PID/status`, sysfs files). Each costs about 15 to 30 minutes: a parser field, a schema
column or Facts key, and at most a lens. Each milestone has a fixed ride-along time box (M1 2 h,
M2 5 h, M3 8 h, M5 2 h). Ride-alongs are done in the order listed in the plan; whatever doesn't fit
moves to its track.

**Later tracks**, in the recommended order:

| Track | Theme | Rows |
| --- | --- | --- |
| T1 | Security and audit (leads to the attack-chain video) | 15 |
| T2 | Containers and compounds | 13 |
| T3 | systemd, D-Bus and the journal | 25 |
| T4 | eBPF deep | 13 |
| T5 | Memory underground | 9 |
| T6 | Network deep and media | 14 |
| T7 | Hardware and terrain | 19 |

Legend for the tables below: **Where** is a milestone (`M3`), a milestone ride-along (`M3 ride`),
a track (`T1`), or `Out`. **Done** stays empty until the row works end to end.

## Filesystem and storage (v1 19, later 8, out 0)

| Row | Where | Done | Notes |
| --- | --- | --- | --- |
| Directory tree | M1 | yes | |
| File metadata | M1 | yes | Inspector |
| File types | M1 | yes | |
| Content type | T1 | | With ELF hardening |
| ELF hardening | T1 | | |
| Hard links | M1 | yes | Identity is the inode; extra names are rendered after v1 |
| Symlinks | M1 ride | yes | Target and broken-link flag, as of the last look at the link |
| setuid / setgid / sticky | M1 | yes | |
| World-writable files and dirs | M1 | yes | |
| File capabilities | M1 ride | yes | Executables only; without the x bit they have no effect |
| ACLs | T1 | yes | Inspector in words, and a lens; ADR 0026 |
| Extended attributes | T1 | yes | Names only, never values: they can hold download addresses |
| Immutable / append-only flags | M1 ride | yes | From `statx`. Image filesystems flag every file, so those are kept apart |
| Sparse files | M1 ride | yes | Allocated blocks vs size, from `statx`; where the holes are is not shown |
| Mount tree | M1 | yes | Live, but a root is not scanned again when something is mounted in it |
| Filesystem types | M1 | yes | |
| Disk usage | M1 ride | yes | `statvfs` every 10 s; not for network and FUSE filesystems, which can hang |
| Block devices | T7 | | |
| btrfs subvolumes and snapshots | T7 | | |
| ostree / composefs deployments | M2 | yes | Shipyard: running, starting next, or kept, with version and kernel. Read from the boot entries and the os-release of each deployment |
| Page cache residency | T5 | | "Lit windows" |
| File change events | M1 | yes | inotify; fanotify after v1 |
| Live file I/O | T4 | | |
| File locks | M3 ride | yes | Town hall: each locked file and who holds or waits for it; also on the file and the process |
| Swap | M2 ride | yes | Reservoir |
| Volatile dirs | M1 ride | yes | tmpfs from mountinfo |
| Hidden files and dirs | M1 ride | yes | A lens, no collector work |

## Processes, threads and scheduling (v1 20, later 5, out 1)

| Row | Where | Done | Notes |
| --- | --- | --- | --- |
| Process list | M3 | yes | Listed at the building of its program, or at a block; compared with `ps`. Figures until 2026-12-17 (ADR 0023) |
| Process tree | M3 | yes | Parent and children in the inspector; a click goes there |
| Threads | M3 | yes | How many, and their names. The load of single threads is left out: it would cost more than all else about processes |
| Command line, cwd, root | M3 | yes | Command lines are redacted in public recordings |
| Environment | Out | | Privacy; already excluded in the inventory |
| State | M3 | yes | |
| Zombies and orphans | M3 ride | yes | A color of their own. Orphans are those whose session has lost its first process |
| Sessions, process groups, TTY | M3 ride | yes | Town hall, one building per terminal; session in the inspector. The process group is sent but not shown |
| Credentials | M3 ride | yes | Inspector: user, groups, and who started it if that differs |
| CPU usage | M3 | yes | List and inspector; twice a second |
| Current CPU and affinity | M3 ride | yes | Inspector; a processor in the power station lists who ran there last |
| Scheduling class and priority | T4 | | Including sched_ext |
| Context switches | M3 ride | yes | Of the first thread, as the kernel counts them per thread |
| Wait channel | T4 | | |
| I/O counters | M3 ride | yes | What reached the disks: inspector and a color. Of other users only with `just sensor-up` |
| OOM score | M3 ride | yes | Inspector: how many would be ended before it |
| Kernel threads | M3 | yes | Citadel staff |
| ptrace relations | M3 ride | yes | Inspector, with a link to the debugger; part of the safety check |
| seccomp and NoNewPrivs | M3 ride | yes | Inspector and safety check |
| Lifecycle events live | M4 | yes | eBPF: the building of the program lights up, and the registry in the town hall counts them. Copies that never start a program (fork without exec) are only listed if they live long enough. Needs `just sensor-up` |
| Exit codes and crashes | M4 | yes | Green, or red for an error code or a signal; code, signal and duration of the last run in the inspector. Not in the list of inhabitants: a process is gone by then. Core dumps in T3 |
| Signals | T4 | | |
| Syscalls live | M4 | yes | Calls per second of the whole system, only with `just sensor-up syscalls`; per process in T4 |
| Delay accounting | T4 | | |
| Run queue per CPU | T4 | | |
| Deleted executables | M3 ride | yes | A square of their own in the guest house |

## Memory (v1 8, later 10, out 2)

| Row | Where | Done | Notes |
| --- | --- | --- | --- |
| System totals | M2 ride | yes | Reservoir: how much is used for what |
| Per-process usage | M3 ride | yes | RSS, in the list and the inspector; PSS later |
| Memory map | T5 | | |
| Shared libraries | T5 | | Shared-library tunnels |
| Region details | T5 | | |
| Writable and executable regions | T5 | | |
| memfd and anonymous files | M3 ride | yes | Counted per process, from the links in `/proc/PID/fd` |
| Virtual to physical mapping | T5 | | |
| Physical page map | T5 | | |
| Buddy allocator | T5 | | |
| Zones and NUMA nodes | Out | | One NUMA node on the target machine |
| Slab caches | T5 | | |
| Huge pages and THP | M2 ride | yes | Reservoir; the mode is at the keep |
| KSM | Out | | Normally inactive on Fedora desktops |
| Paging activity | M2 ride | yes | Reservoir, the pumps |
| Page faults live | T4 | | |
| zram and swap | M2 ride | yes | Reservoir: stored, compressed, and the memory it takes |
| Memory pressure | M2 ride | yes | Power station, the control room |
| OOM kills | T4 | | |
| Kernel memory | M2 ride | yes | Reservoir, one tank |

## systemd, services and boot (v1 3, later 11, out 4)

| Row | Where | Done | Notes |
| --- | --- | --- | --- |
| Units | T3 | | |
| Unit states | T3 | | |
| Dependency graph | T3 | | |
| Unit to process mapping | M3 | yes | Town hall: a unit is its control group. From cgroup paths, no D-Bus needed |
| Socket activation | T3 | | |
| Timers | T3 | | |
| User instance | T3 | | |
| Service sandboxing | T3 | | |
| Security exposure score | T3 | | |
| Drop-ins and generators | Out | | Configuration archaeology with no visual form |
| Podman Quadlets | T2 | | |
| logind sessions, seats, users | T3 | | |
| Other systemd daemons | Out | | Covered by their own rows (DNS, journal, hotplug, OOM) |
| Boot timeline | T3 | | |
| Boot entries and kernel cmdline | M2 ride | yes | Shipyard; the command line is at the keep |
| Secure Boot state | M2 ride | yes | Citadel, the wall. Explained and judged, like all protections |
| TPM measured boot | Out | | Root-only hashes with no visual meaning |
| initramfs | Out | | An offline archive, not live state |

## cgroups and resource control (v1 7, later 4, out 0)

| Row | Where | Done | Notes |
| --- | --- | --- | --- |
| Hierarchy | M3 ride | yes | Town hall, plates inside plates |
| Membership | M3 ride | yes | A click on a group lists its processes, and the other way round |
| CPU | M3 ride | yes | Color of the building |
| Memory | M3 ride | yes | Height of the building, and the limit |
| I/O | M3 ride | yes | Inspector |
| PIDs | M3 ride | yes | Inspector, with the limit |
| Pressure (PSI) | M3 ride | yes | Inspector |
| cpuset | T2 | | |
| Freezer | T2 | | |
| Device access | T2 | | |
| Attached cgroup BPF programs | T2 | | |

## Namespaces and containers (v1 4, later 7, out 0)

| Row | Where | Done | Notes |
| --- | --- | --- | --- |
| Namespace types | M3 ride | yes | All eight, in the inspector of a process |
| Namespace groups | M3 ride | yes | Town hall, the sandboxes: who shares one with whom |
| User namespace mappings | M3 ride | yes | Inspector: who root in there really is |
| Podman containers | T2 | | |
| Image layers | T2 | | |
| toolbox / distrobox | T2 | | |
| Flatpak sandboxes | T2 | | |
| Container networking | T2 | | |
| chroot and pivot_root | M3 ride | yes | Inspector, if the root differs from `/` |
| Virtual machines | T2 | | |
| Escape surface | T2 | | |

## Security (v1 11, later 12, out 2)

| Row | Where | Done | Notes |
| --- | --- | --- | --- |
| Users and groups | M3 ride | yes | Town hall; names also on files and processes. Placeholders in public recordings (M6) |
| Current and past logins | T3 | | |
| Password hash algorithms | Out | | Reads `/etc/shadow` as root for almost nothing to show |
| sudo and polkit rules | T1 | | |
| Process credentials | M3 ride | yes | See Credentials |
| Process capabilities | M3 ride | yes | All five sets in the inspector; the safety check judges them |
| SELinux mode and policy | M2 ride | yes | Mode in v1; policy and booleans in T1 |
| SELinux process domains | M3 ride | yes | Inspector and safety check |
| SELinux file labels | T1 | yes | Every file in the inspector; the lens shows files without a rule, entry points of confined programs, container content |
| SELinux denials live | T1 | yes | Citadel, the refusals: one building per broken rule, from the kernel and from the message bus (audit netlink, `CAP_AUDIT_READ`, ADR 0027). The attack-chain video comes in M6 |
| seccomp filters | T1 | | Filter dump; the mode itself is an M3 ride-along. The dump needs `CAP_SYS_ADMIN`, which the user declined on 2026-12-18 (ADR 0027): open until that changes |
| Active LSMs | M2 ride | yes | Citadel, the guards, in the order in which they are asked |
| Yama ptrace scope | M2 ride | yes | Citadel, the wall |
| Kernel lockdown | M2 ride | yes | Citadel, the wall |
| Hardening sysctls | M2 ride | yes | Citadel, the wall. Only root can read `net.core.bpf_jit_harden` |
| Audit subsystem | T1 | yes | Citadel, the audit office: records by type, and whether the log is read (ADR 0027). The rules loaded in the kernel need `CAP_AUDIT_CONTROL`, which the user declined on 2026-12-18 |
| Kernel keyrings | T1 | | |
| Module signing and IMA/EVM | T1 | | |
| Firewall | T1 | | Needs `CAP_NET_ADMIN`, which the user declined on 2026-12-18 (ADR 0027): open until that changes |
| Listening attack surface | M5 | yes | City gates, the doors: red when open to every network (ADR 0025) |
| CPU vulnerability mitigations | M2 ride | yes | Citadel, the shields |
| Portal permissions | T3 | | |
| Input device readers | T1 | | |
| Secret service | Out | | Privacy, little value |
| Loaded eBPF programs | T1 | | All of them need `CAP_SYS_ADMIN`, which the user declined on 2026-12-18 (ADR 0027). Those that a process holds open can be found through its file descriptors, without a new right |

## Networking (v1 9, later 11, out 1)

| Row | Where | Done | Notes |
| --- | --- | --- | --- |
| Interfaces | M5 | yes | City gates, one gate each, with kind and state, from rtnetlink (ADR 0024) |
| Addresses | M5 | yes | City gates |
| Routes and rules | M5 ride | yes | City gates; routes of the table `local` are left out, they only repeat the own addresses |
| Neighbors | M5 ride | yes | City gates. MACs removed in public recordings |
| TCP/UDP sockets | M5 | yes | City gates, doors and connections, from sock_diag |
| Socket owner | M5 | yes | The inodes from `/proc/PID/fd`, joined in the browser; the people of a door or connection |
| Exposure | M5 | yes | Any address, the loopback, or one address |
| Connection health | M5 ride | yes | `tcp_info`: round trip, packets sent again, bytes, in the inspector |
| Interface traffic | M5 ride | yes | The height of a gate; errors make it red |
| Per-process traffic live | T4 | | |
| Packet flow | T6 | | |
| DNS lookups | T6 | | |
| GeoIP | T6 | | Mind the database license (ADR 0011) |
| Reverse DNS / ASN | T6 | | |
| Connection tracking | T6 | | |
| Firewall hits | T6 | | |
| Wi-Fi and Bluetooth | T6 | | |
| VPN tunnels | T6 | | |
| Traffic control | Out | | Default `fq_codel` everywhere; nothing to see |
| XDP and TC programs | T6 | | |
| Netlink sockets | T6 | | |

## Inter-process communication (v1 6, later 7, out 1)

| Row | Where | Done | Notes |
| --- | --- | --- | --- |
| Anonymous pipes | M5 | yes | City gates, one block per group of processes that share pipes; roads with M6. Which end reads is left out |
| Named pipes (FIFOs) | M1 ride | yes | File type from `statx`. Who uses one is not shown yet: in `/proc/PID/fd` it is a path, not `pipe:[…]`, so the pipes of M5 don't include it; with T6 |
| Unix domain sockets | M5 | yes | City gates, one block per listening socket with those connected (sock_diag peers) |
| D-Bus system bus | T3 | | |
| D-Bus session bus | T3 | | |
| D-Bus messages live | T3 | | |
| System V IPC | T6 | | |
| POSIX shared memory | M1 ride | yes | Files in `/dev/shm`; who maps them comes after v1 |
| POSIX message queues | Out | | Practically unused on a desktop |
| memfd sharing | M3 ride | yes | Town hall: each shared piece and who has it |
| Event fds | M3 ride | yes | Counted per process. Who shares one can’t be seen: the kernel gives no number to tell them apart |
| fd passing | T4 | | |
| Futexes | T4 | | |
| PipeWire graph | T6 | | |

## Kernel internals (v1 10, later 7, out 3)

| Row | Where | Done | Notes |
| --- | --- | --- | --- |
| Version and build config | M2 ride | yes | Citadel, the keep and the build options: those that protect or explain the kernel, not all of them |
| Loaded modules | M2 ride | yes | Citadel: size, users, signed or not |
| Taint flags | M2 ride | yes | Citadel, the keep: every reason in words |
| Syscall gates | M4 | yes | Twelve gates in the wall of the citadel, by what the calls are for; the single calls are in the inspector |
| Interrupts | M2 ride | yes | Bell tower: per device and per processor, but not which device rings which processor |
| Softirqs | M2 ride | yes | Bell tower |
| Kernel threads | M3 | yes | Citadel staff |
| Workqueues | T4 | | |
| Scheduler | T4 | | |
| Timers | T7 | | |
| Kernel symbols | Out | | Security-sensitive addresses, no visual |
| Loaded eBPF programs and maps | T1 | | As Loaded eBPF programs |
| Tracing infrastructure | Out | | A list of tracepoints; meta, not system state |
| sysctl tunables | M2 ride | yes | Hardening subset; the full list later |
| Kernel log | T3 | | News ticker |
| Crashes and oopses | T7 | | pstore |
| Livepatches | M2 ride | yes | Citadel, the repairs. Tested with made-up files only: no patch was at hand |
| Entropy and RNG | Out | | Since kernel 5.18 there is no entropy count worth showing |
| Kernel memory use | M2 ride | yes | Reservoir. Sums only: the list of slab caches needs root (T5) |
| Loaded firmware | T7 | | |

## Hardware and devices (v1 4, later 14, out 3)

| Row | Where | Done | Notes |
| --- | --- | --- | --- |
| CPU topology | M2 ride | yes | Power station: threads of one core stand side by side |
| CPU frequency and idle states | M2 ride | yes | Power station |
| CPU caches | T7 | | |
| Hardware counters | T7 | | |
| Temperatures and fans | M2 ride | yes | Weather station. Haze and lighting come with the visual pass (M6) |
| Power and battery | M2 ride | yes | Weather station |
| Energy use | T7 | | |
| GPU | T7 | | |
| PCI tree | T7 | | |
| USB tree | T7 | | |
| Hotplug events | T7 | | udev netlink |
| Device to driver to module | T7 | | |
| Input devices | T7 | | |
| Camera and microphone | T7 | | |
| Sound cards | Out | | The PipeWire graph shows audio better |
| Storage devices | T7 | | |
| DMI / SMBIOS | Out | | Machine identity, no visual |
| ACPI | Out | | Root, abstract |
| IOMMU groups | T7 | | |
| Thunderbolt security | T7 | | |
| TPM | T7 | | |

## Time, logging and observability (v1 2, later 6, out 0)

| Row | Where | Done | Notes |
| --- | --- | --- | --- |
| Uptime and load average | M2 ride | yes | Power station, the load tower |
| Pressure stall info | M2 ride | yes | Power station, the control room |
| Clocks and time sync | T3 | | |
| Journal | T3 | | |
| Journal live stream | T3 | | |
| Scheduled jobs | T3 | | |
| Core dumps | T3 | | |
| Package changes | T3 | | rpm-ostree, Flatpak, Homebrew |

## Desktop and session layer (v1 1, later 6, out 1)

| Row | Where | Done | Notes |
| --- | --- | --- | --- |
| Wayland clients | M5 ride | yes | The people of the block `wayland-0` in the City gates |
| XWayland apps | T6 | | |
| Windows and owners | Out | | Needs a GNOME Shell extension; Wayland hides this by design |
| Desktop portals | T3 | | |
| Flatpak apps | T2 | | |
| Session services | T3 | | |
| Media graph | T6 | | |
| Notifications | T3 | | Traffic only, never content |

## Infrastructure after v1 (not inventory rows)

- fanotify (`FAN_MARK_FILESYSTEM`) plus server-side aggregation for the full 2.1M-entry city.
- An SELinux policy module for the sensor.

## Visual pass (M6, not inventory rows)

Data comes first (ADR 0008, amendment; ADR 0023, which also has the direction). Collected here so nothing is lost:
figures for processes, lines from the kernel to the programs it starts, fog and bloom, night mode,
materials and building shapes, smooth growth and movement, a better opening camera.
