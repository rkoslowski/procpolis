# Scope: every inventory row and where it lands

This file places each of the 230 rows of [procpolis-inventory.md](procpolis-inventory.md) in exactly
one group. Move rows between groups here, with a reason; mark a row done when it lands.

| Group | Rows | Meaning |
| --- | --- | --- |
| Done | 183 | Works end to end |
| Open | 0 | In one of the tracks R4 to R7, before M6 |
| Out | 47 | Skipped, with a reason |

**The rule** (ADR 0028, 2026-12-19, superseding ADR 0016): a row stays only if it teaches something about this system
**and** fits the city naturally. The column **Form** says how it is seen:

| Form | Meaning |
| --- | --- |
| Place | A building, district, ground or light of its own |
| Look | Changes how buildings look: height, color, a mark, a lens |
| Detail | Only in the inspector, when you click or hover |

**Order.** All data is collected before anything is published or polished (decided 2026-12-15, ADR 0023):

| Step | Content |
| --- | --- |
| M1 to M5 | Done: the filesystem, the vitals and the kernel, the inhabitants, the build storm, the City gates |
| R1 to R7 | The tracks below: the rest of the data |
| M6, last | Going public = v1: replay in the browser, redaction tool, demo VM recordings, hosted demo, the visual pass, the video |

**Tracks**, in this order. They replace the tracks T1 to T7 of the first plan; T1 delivered SELinux file labels, ACLs,
extended attributes, SELinux denials and the audit log.

| Track | Theme | Open rows |
| --- | --- | --- |
| R1 | Security without a new interface (done 2026-12-20) | 0 |
| R2 | Compounds (done 2026-12-20) | 0 |
| R3 | systemd and D-Bus: units, the timetable, sandboxing, firewalld, the journal (done 2026-12-20) | 0 |
| R4 | The workshop and the storage: devices, GPU, disks | 0 |
| R5 | Memory and scheduling: maps, libraries, caches, run queues | 0 |
| R6 | eBPF, small: file I/O, signals, OOM kills | 0 |
| R7 | Network, small: traffic per process, Wi-Fi, XDP, netlink | 0 |

Legend for the tables below: **Where** is a milestone (`M3`), a milestone ride-along (`M3 ride`), a track (`R1`; `T1` for the rows done in the first security track), or
`Out`. **Done** stays empty until the row works end to end. A row that joins another says "With …" and is done with it.

## Filesystem and storage (done 25, open 0, out 2)

| Row | Where | Form | Done | Notes |
| --- | --- | --- | --- | --- |
| Directory tree | M1 | Place | yes | The districts |
| File metadata | M1 | Look | yes | Size is the height; the rest in the inspector |
| File types | M1 | Look | yes | A view, and a shape per type (M6) |
| Content type | R1 | Look | yes | The lens "What a file is": program, library, script or source, text, pictures, archive, link. Read from the first 4 KiB only for files with an execute bit or a `.so` name (ELF, `#!` and its interpreter); every other file by its name, since reading 160,000 files in `/usr` took 18 s with a cold cache (decided 2026-12-20) |
| ELF hardening | R1 | Detail | yes | Inspector of programs and libraries, no lens (nearly all pass on Fedora): PIE, NX stack, RELRO (partial or full), stack canary, FORTIFY, and what is missing. From the program headers in the first 4 KiB, the dynamic section and the names it imports, like checksec; a library that defines `__*_chk` itself (libc) counts as fortified. Linked libraries with Shared libraries |
| Hard links | M1 | Detail | yes | Identity is the inode; the link count in the inspector. No lens, no extra buildings (ADR 0028) |
| Symlinks | M1 ride | Detail | yes | Target and broken-link flag in the inspector, as of the last look at the link; no lens (ADR 0028) |
| setuid / setgid / sticky | M1 | Look | yes | The view "Security", in three groups, with world-writable, file capabilities and ACLs |
| World-writable files and dirs | M1 | Look | yes | In the lens of setuid / setgid / sticky |
| File capabilities | M1 ride | Look | yes | In the lens of setuid / setgid / sticky; executables only, without the x bit they have no effect |
| ACLs | T1 | Detail | yes | Inspector in words, and part of the rights lens; ADR 0026 |
| Extended attributes | T1 | Detail | yes | Names only, never values: they can hold download addresses |
| Immutable / append-only flags | M1 ride | Detail | yes | From `statx`, in the inspector; no lens: every file of an image has them (ADR 0028) |
| Sparse files | M1 ride | Detail | yes | Allocated blocks vs size in the inspector; no lens (ADR 0028) |
| Mount tree | M1 | Place | yes | Live, but a root is not scanned again when something is mounted in it |
| Filesystem types | M1 | Look | yes | The lens "Filesystem", tmpfs included |
| Disk usage | M1 ride | Look | yes | `statvfs` every 10 s; not for network and FUSE filesystems, which can hang. The roundhouse in the center shows how full a disk is |
| Block devices | R4 | Place | yes | The quarter Storage: a roundhouse for each disk, with a locomotive for each 10% that is full; its partitions, and what is mapped from them (LUKS, LVM, RAID), zram and loop devices are details (ADR 0035). From `/sys/class/block` (`partition`, `slaves`, `dm/uuid`, `md/level`) and udev's `ID_FS_TYPE`; where each filesystem is mounted from the mount table. Since M6, step 6, also how much is read from each disk and written to it (`/sys/block/*/stat`, every second), which turns its turntable |
| btrfs subvolumes and snapshots | R4 | Place | yes | Detail on the disk, in Storage: the mounted subvolumes, from `subvol=` in PID 1's mountinfo (no root); no list of snapshots |
| ostree / composefs deployments | M2 | Place | yes | Shipyard: running, starting next, or kept, with version and kernel. Read from the boot entries and the os-release of each deployment |
| Page cache residency | Out |  |  | Decided 2026-12-24, until then "maybe". It was to light the windows of files that are in memory. `cachestat` is refused for files of others, and on overlayfs, which `/usr` is on image-based systems, it reports nothing even for files that are completely in memory (tried 2026-12-21). Asking about every file again and again would also cost the sensor too much, and lit windows already mean that a program runs. The Gasometer shows the page cache as a whole |
| File change events | M1 | Look | yes | inotify; fanotify after v1 |
| Live file I/O | R6 | Look | yes | Look: a file glows white while a process writes to it (reading only in the inspector since 2026-12-23), and both inspectors name the other one (eBPF, ADR 0032). Off unless asked for: `just sensor-up files`. Not for files mapped into memory |
| File locks | M3 ride | Detail | yes | Each lock in the inspector of the file and of the process; the town hall section is gone (ADR 0028) |
| Swap | M2 ride | Place | yes | Gasometer |
| Volatile dirs | M1 ride | Look | yes | tmpfs, in the lens "Filesystem"; the lens "In memory only" is gone (ADR 0028) |
| Hidden files and dirs | Out |  |  | The name says it; the lens is gone (ADR 0028) |

## Processes, threads and scheduling (done 24, open 0, out 2)

| Row | Where | Form | Done | Notes |
| --- | --- | --- | --- | --- |
| Process list | M3 | Place | yes | Listed at the building of its program, or at a block; compared with `ps`. Lit windows say how many run and how hard they work; no figures (decided 2026-12-23) |
| Process tree | M3 | Detail | yes | Parent and children in the inspector; a click goes there |
| Threads | M3 | Detail | yes | How many, and their names. The load of single threads is left out: it would cost more than all else about processes |
| Command line, cwd, root | M3 | Detail | yes | Command lines are redacted in public recordings |
| Environment | Out |  |  | Privacy; already excluded in the inventory |
| State | M3 | Detail | yes | Grouping in the list of inhabitants, and the inspector; no figures (decided 2026-12-23) |
| Zombies and orphans | M3 ride | Look | yes | A color of their own. Orphans are those whose session has lost its first process |
| Sessions, process groups, TTY | M3 ride | Detail | yes | Session and terminal in the inspector; the terminal buildings of the town hall are gone (ADR 0028). The process group is sent but not shown |
| Credentials | M3 ride | Detail | yes | Inspector: user, groups, and who started it if that differs |
| CPU usage | M3 | Look | yes | List and inspector; twice a second |
| Current CPU and affinity | M3 ride | Detail | yes | Inspector; a processor in the power station lists who ran there last |
| Scheduling class and priority | R5 | Detail | yes | Inspector: class (normal, real-time, batch, idle, deadline, sched_ext), nice and real-time priority, from `/proc/PID/stat`; kernel threads too |
| Context switches | M3 ride | Detail | yes | Of the first thread, as the kernel counts them per thread |
| Wait channel | Out |  |  | A kernel function name: the state says what matters, and the stack needs root (ADR 0028) |
| I/O counters | M3 ride | Look | yes | What reached the disks: inspector and a color. Of other users only with `just sensor-up` |
| OOM score | M3 ride | Detail | yes | Inspector: how many would be ended before it |
| Kernel threads | M3 | Look | yes | Reichstag: the more they work, the more windows of the house are lit; the list is in the info panel |
| ptrace relations | M3 ride | Detail | yes | Inspector, with a link to the debugger; part of the safety check |
| seccomp and NoNewPrivs | M3 ride | Detail | yes | Inspector and safety check |
| Lifecycle events live | M4 | Look | yes | eBPF: the building of the program lights up, and the registry in the info panel of the town hall counts them. Copies that never start a program (fork without exec) are only listed if they live long enough. Needs `just sensor-up` |
| Exit codes and crashes | M4 | Look | yes | Red for an error code or a signal; a good end doesn't show since 2026-12-23; code, signal and duration of the last run in the inspector. Not in the list of inhabitants: a process is gone by then. Core dumps in R3 |
| Signals | R6 | Detail | yes | Detail: the last five signals a process got from others or the kernel, and from whom (eBPF, `signal_generate`, ADR 0032). No masks, no SIGCHLD, nothing a process sends to itself |
| Syscalls live | M4 | Place | yes | Calls per second of the whole system, only with `just sensor-up syscalls`; per process as a detail in R6 |
| Delay accounting | R5 | Detail | yes | With Run queue per CPU: the share of the time that the first thread was ready but had to wait for a processor (`/proc/PID/schedstat`); no taskstats, no root |
| Run queue per CPU | R5 | Detail | yes | In the info panel of the power station, a queue for each processor: how many wait, on average (`/proc/schedstat`) |
| Deleted executables | M3 ride | Place | yes | The ruin of the Tacheles; its label says how many programs need a restart (ADR 0035) |

## Memory (done 15, open 0, out 5)

| Row | Where | Form | Done | Notes |
| --- | --- | --- | --- | --- |
| System totals | M2 ride | Place | yes | Gasometer: a ring for each use, with one for what the kernel counts nowhere (drivers, mostly graphics) |
| Per-process usage | M3 ride | Look | yes | RSS, in the list and the inspector; PSS stays out (255 ms per pass) |
| Memory map | R5 | Detail | yes | A summary per process: its own memory, files and shared memory in RAM; the size of its stack, its code and that of its libraries (`/proc/PID/status`); not every region |
| Shared libraries | R5 | Look | yes | The lens "Running programs" also lights libraries in use; who uses them in the inspector of the library. From `/proc/PID/maps`, read when a process starts, some seconds later, and every two minutes. Not those inside containers. Roads to the libraries of what is selected since M6, step 6 |
| Region details | Out |  |  | Too deep; the memory map summary says enough (ADR 0028) |
| Writable and executable regions | R5 | Detail | yes | How many there are, in the inspector and the safety check, from the same maps |
| memfd and anonymous files | M3 ride | Detail | yes | Counted per process, from the links in `/proc/PID/fd` |
| Virtual to physical mapping | Out |  |  | Root, large, abstract (ADR 0028) |
| Physical page map | Out |  |  | Needs `CAP_SYS_ADMIN`, declined on 2026-12-18 (ADR 0028) |
| Buddy allocator | R5 | Detail | yes | On "Empty", the space above the rings: free blocks by size, over all zones (`/proc/buddyinfo`) |
| Zones and NUMA nodes | Out |  |  | One NUMA node on the target machine |
| Slab caches | R5 | Detail | yes | On the ring "Kernel": the ten largest caches (`/proc/slabinfo`, root only, read with `CAP_DAC_READ_SEARCH`) |
| Huge pages and THP | M2 ride | Detail | yes | In the info panel of the Gasometer (ADR 0035); the mode is at the Reichstag |
| KSM | Out |  |  | Normally inactive on Fedora desktops |
| Paging activity | M2 ride | Place | yes | Gasometer, the pumps |
| Page faults live | R5 | Detail | yes | Minor and major faults per process and second, from `/proc/PID/stat`, instead of eBPF |
| zram and swap | M2 ride | Place | yes | Gasometer: stored, compressed, and the memory it takes |
| Memory pressure | M2 ride | Detail | yes | Info panel of the power station |
| OOM kills | R6 | Look | yes | Look: the building of the ended program glows red, and it gets a building among the crashes; its inspector says when (eBPF, `mark_victim`, ADR 0032). Systemd-oomd's reasons are in the journal (R3) |
| Kernel memory | M2 ride | Place | yes | Gasometer, the lowest ring |

## systemd, services and boot (done 15, open 0, out 3)

| Row | Where | Form | Done | Notes |
| --- | --- | --- | --- | --- |
| Units | R3 | Place | yes | Services and scopes are the town hall buildings (their control groups), with the facts of systemd over the system bus (ADR 0030); only the ten groups with the most memory in each of two blocks have a house, and those that failed (visual pass); units without processes are in the info panel; targets, mounts, devices and stopped units get none |
| Unit states | R3 | Look | yes | Failed units red, blue while systemd starts, stops or reloads them (blinking waits for the visual pass, M6); the state in words in the inspector |
| Dependency graph | R3 | Detail | yes | Needs, wants, starts after, wanted by, as names in the inspector; no graph drawn. Not clickable yet: the inspector has no links between facts (M6) |
| Unit to process mapping | M3 | Place | yes | Town hall: a unit is its control group. From cgroup paths, no D-Bus needed |
| Socket activation | R3 | Detail | yes | On the door or Unix socket in the info panel of the City gates, matched by port or path: "systemd holds it and starts X when the first program connects", or "handed it to X, which runs"; with the socket unit's facts (listens on, starts, one process per connection). Sockets that nobody holds open now are units without processes in the town hall |
| Timers | R3 | Place | yes | The timetable in the town hall: one building per timer of the system, with what it starts, when (its OnCalendar= and the like), when it ran last and runs next, and whether it catches up missed times. Timers of the user's own manager are not on the system bus |
| User instance | R3 | Place | yes | What the control groups show (M3): the user's manager and its units are squares and blocks of flats, without systemd's facts; the user bus can be reached by neither the sensor nor the server |
| Service sandboxing | R3 | Detail | yes | On the unit: who it runs as, which of 22 protections are on and off, how many rights it keeps. The safety check counts the protections as a limit of a service with the rights of root, and names those that are off |
| Security exposure score | R3 | Look | yes | "Group by: Locked in by systemd" for the inhabitants (lenses color files, ADR 0028): well, partly, hardly, by the share of protections on. Each counts the same, not with the weights of `systemd-analyze security` |
| Drop-ins and generators | R3 | Detail | yes | Moved from Out (ADR 0028): "defined in" (the unit file), "changed by" (drop-ins), "generated from" (a generator's input, such as `/etc/fstab`) |
| Podman Quadlets | R2 | Detail | yes | On the compound: the service that runs it and the `.container` file it was declared in, when conmon runs in a service whose generated unit names a Quadlet file (`SourcePath=`); the container itself is found in `libpod-payload-<id>` (`--cgroups=split`) |
| logind sessions, seats, users | R3 | Detail | yes | On the building of the user: each session in words (a desktop on seat0, a terminal from another computer, its own systemd) and as facts (kind, class, seat, through which PAM service, since when, its first process). From logind over the system bus, not `/run/systemd/sessions`, whose files say "private data, do not parse" (ADR 0030) |
| Other systemd daemons | Out |  |  | Covered by their own rows (DNS, journal, hotplug, OOM) |
| Boot timeline | R3 | Detail | yes | On the running image in the shipyard (a building of its own without images): firmware, loader, kernel, initrd, userspace and in all, from systemd's monotonic timestamps; "still starting" until systemd has finished. Each unit's own start time and how long it took come with its facts (since, took to start) |
| Boot entries and kernel cmdline | M2 ride | Detail | yes | In the info panel of the Shipyard (ADR 0035); the command line is at the Reichstag |
| Secure Boot state | M2 ride | Look | yes | Reichstag, a bollard. Explained and judged, like all protections |
| TPM measured boot | Out |  |  | Root-only hashes with no visual meaning |
| initramfs | Out |  |  | An offline archive, not live state |

## cgroups and resource control (done 10, open 0, out 1)

| Row | Where | Form | Done | Notes |
| --- | --- | --- | --- | --- |
| Hierarchy | M3 ride | Detail | yes | The tree in the info panel of the town hall. Squares on squares were hard to read (visual pass) |
| Membership | M3 ride | Detail | yes | A click on a group lists its processes, and the other way round |
| CPU | M3 ride | Look | yes | Color of the building |
| Memory | M3 ride | Look | yes | Height of the building, and the limit |
| I/O | M3 ride | Detail | yes | Inspector |
| PIDs | M3 ride | Detail | yes | Inspector, with the limit |
| Pressure (PSI) | M3 ride | Detail | yes | Inspector |
| cpuset | R3 | Detail | yes | "may use processors" on the group, only when its `cpuset.cpus.effective` is not all of the root group's |
| Freezer | R3 | Look | yes | A frozen group is blue and says "frozen" (`cgroup.events`); iced looks wait for the visual pass (M6) |
| Device access | R3 | Detail | yes | On the unit: "devices" from `DevicePolicy=` and `DeviceAllow=` of systemd, not the BPF programs |
| Attached cgroup BPF programs | Out |  |  | Needs `CAP_SYS_ADMIN`, declined on 2026-12-18 (ADR 0028) |

## Namespaces and containers (done 11, open 0, out 0)

| Row | Where | Form | Done | Notes |
| --- | --- | --- | --- | --- |
| Namespace types | M3 ride | Detail | yes | All eight, in the inspector of a process |
| Namespace groups | M3 ride | Place | yes | Container terminal, one sandpit for all of them (ADR 0035): who shares one with whom; processes of a container are in its compound instead (ADR 0029) |
| User namespace mappings | M3 ride | Detail | yes | Inspector: who root in there really is |
| Podman containers | R2 | Place | yes | A shipping container at the container terminal per running container (called "compound" in the code), with the processes of its control group: name, image, who started it, namespaces, user mapping, rights, seccomp, SELinux, host folders. From the command line of `conmon`, the bundle's `config.json` and `containers.json`, only files of conmon's owner; no API (ADR 0029). Stopped containers have no conmon and don't appear |
| Image layers | R2 | Detail | yes | On the compound: the image's layers below its own and their size, and the folder its writes go to; from `layers.json` (and `volatile-layers.json`), followed down from the container's own layer. Added 2026-12-23: a stack per image, used or not, with the disk space it uses (ADR 0034, done in M6, step 5) |
| toolbox / distrobox | R2 | Place | yes | A compound of that kind, which says what it shares on purpose: home, session, the host's files |
| Flatpak sandboxes | R2 | Place | yes | A compound per running app with the processes of its scope; red if a permission leads out (host or home writable, `org.freedesktop.Flatpak`, the whole session bus), what it shares listed (network, all devices, X11, SSH agent, keyring). From `/.flatpak-info` through `/proc/PID/root`, only files of the process's owner (ADR 0029). Its processes then don't count as sandboxed in the safety check |
| Container networking | R2 | Detail | yes | On the compound: pasta or slirp4netns (matched by the namespace path on their command line) with the ports forwarded from the host, a bridge, none, the host's network, or another container's (a pod) |
| chroot and pivot_root | M3 ride | Detail | yes | Inspector, if the root differs from `/` |
| Virtual machines | R2 | Detail | yes | A process that holds a KVM machine (`anon_inode:kvm-vm`, its processors `kvm-vcpu:N`) runs a virtual machine; holding `/dev/kvm` alone only asks. Inspector line, and a building in the compounds named after QEMU's `-name`; no libvirt |
| Escape surface | R2 | Look | yes | A container compound is red if it has a way out (privileged, root of the host inside, the host's files or the starter's home writable); what it only shares is listed. Its processes then don't count as sandboxed in the safety check. Flatpak permissions with Flatpak sandboxes |

## Security (done 20, open 0, out 5)

| Row | Where | Form | Done | Notes |
| --- | --- | --- | --- | --- |
| Users and groups | M3 ride | Place | yes | Town hall: a house per person, other accounts and groups in its info panel; names also on files and processes. Placeholders in public recordings (M6) |
| Current and past logins | R3 | Detail | yes | Current logins with logind sessions, including where a remote one comes from; no history (ADR 0028) |
| Password hash algorithms | Out |  |  | Reads `/etc/shadow` as root for almost nothing to show |
| sudo and polkit rules | R1 | Detail | yes | Town hall, users and groups: who may become root with sudo, through which rule, and whether a password is asked (weak if not). From the simple lines of `/etc/sudoers` and what it includes, read with `CAP_DAC_READ_SEARCH`; polkit rules are JavaScript and stay out (ADR 0028) |
| Process credentials | M3 ride | Detail | yes | See Credentials |
| Process capabilities | M3 ride | Detail | yes | All five sets in the inspector; the safety check judges them |
| SELinux mode and policy | M2 ride | Look | yes | The flag on the roof (AppArmor's, where that does the job); the name of the policy and the booleans that differ from their default as details in R1 |
| SELinux process domains | M3 ride | Detail | yes | Inspector and safety check |
| SELinux file labels | T1 | Detail | yes | Every file in the inspector. The lens went on 2026-12-23: few could read it |
| SELinux denials live | T1 | Look | yes | Reichstag, the visitor pavilion flashes red and lists the broken rules, from the kernel and from the message bus (audit netlink, `CAP_AUDIT_READ`, ADR 0027). Also those of AppArmor, on systems that have it instead. The attack-chain video comes after v1 |
| seccomp filters | Out |  |  | The dump needs `CAP_SYS_ADMIN`, declined on 2026-12-18; the mode stays in the inspector (seccomp and NoNewPrivs) (ADR 0028) |
| Active LSMs | M2 ride | Detail | yes | Reichstag, the info panel of the visitor pavilion, in the order in which they are asked |
| Yama ptrace scope | M2 ride | Look | yes | Reichstag, a bollard |
| Kernel lockdown | M2 ride | Look | yes | Reichstag, a bollard |
| Hardening sysctls | M2 ride | Look | yes | Reichstag, bollards. Only root can read `net.core.bpf_jit_harden` |
| Audit subsystem | T1 | Detail | yes | Info panel of the Reichstag: records by type, and whether the log is read (ADR 0027). The rules loaded in the kernel need `CAP_AUDIT_CONTROL`, which the user declined on 2026-12-18 |
| Kernel keyrings | Out |  |  | `/proc/keys` shows a reader only the keys it may view, so the sensor sees its own and not the keys the kernel trusts for modules (2026-12-19) |
| Module signing and IMA/EVM | R1 | Look | yes | Reichstag, bollards: module signatures (`sig_enforce`), IMA (how many files it measured) and EVM (on or off), from securityfs with `CAP_DAC_READ_SEARCH`. IMA's rules need `CAP_SYS_ADMIN`, so whether it refuses changed files stays unknown |
| Firewall | R3 | Look | yes | Over the read-only D-Bus of firewalld, no new right (ADR 0030): the zones in use and the default one, in the info panel of the painted wall at the City gates (ADR 0035), with their services and the ports those stand for; red when a zone lets in everything or more than a thousand ports (Fedora Workstation lets in 1025 to 65535). A door that listens on every network is red only if a zone lets others in to its port, and blue if the firewall keeps them out. Any zone in use counts, not only that of the interface (a door on every address has none). The sensor never starts a stopped firewalld. No hit counters, no nftables rules of other firewalls |
| Listening attack surface | M5 | Look | yes | City gates: a gap with a red light in the painted wall for each program that can be reached from outside (ADR 0025, ADR 0035). Doors that only this computer can use are in the info panel |
| CPU vulnerability mitigations | M2 ride | Look | yes | Reichstag, the panes of the dome |
| Portal permissions | Out |  |  | On the session bus of the user, out of reach; the Flatpak permissions in the compounds say most of it (ADR 0028) |
| Input device readers | R1 | Detail | yes | The inspector of a process names the input devices it has open (fd links; name from sysfs, kind from udev's database); the safety check worries about a keyboard read by anything but the desktop |
| Secret service | Out |  |  | Privacy, little value |
| Loaded eBPF programs | R1 | Detail | yes | Through the fds that processes hold (kind and ID from fdinfo): in the inspector of the process, and by kind in the info panel of the Reichstag with its holders. Programs only the kernel holds need `CAP_SYS_ADMIN`, declined |

## Networking (done 13, open 0, out 8)

| Row | Where | Form | Done | Notes |
| --- | --- | --- | --- | --- |
| Interfaces | M5 | Place | yes | City gates, one gate each, with kind and state, from rtnetlink (ADR 0024) |
| Addresses | M5 | Detail | yes | On their gate; the blocks go (ADR 0028) |
| Routes and rules | M5 ride | Detail | yes | On their gate, and the default route marks the main gate; the blocks go (ADR 0028) |
| Neighbors | M5 ride | Detail | yes | In the info panel of their gate, because tents in front of it said nothing without a click (ADR 0035). MACs removed in public recordings |
| TCP/UDP sockets | M5 | Place | yes | City gates, from sock_diag: a van per program with connections; single sockets in the info panel (ADR 0035) |
| Socket owner | M5 | Detail | yes | The inodes from `/proc/PID/fd`, joined in the browser; the people of a door or connection |
| Exposure | M5 | Look | yes | Any address, the loopback, or one address |
| Connection health | M5 ride | Detail | yes | `tcp_info`: round trip, packets sent again, bytes, in the inspector |
| Interface traffic | M5 ride | Look | yes | The height of a gate; errors make it red |
| Per-process traffic live | R7 | Look | yes | Detail: bytes per second over TCP, summed over the connections of a process (`tcp_info`, no eBPF). UDP isn't counted |
| Packet flow | Out |  |  | Root or eBPF, heavy; moving roads in M6 come from the traffic per connection (ADR 0028) |
| DNS lookups | Out |  |  | Root, and it is a browsing history in every recording (ADR 0028) |
| GeoIP | Out |  |  | A licensed database, and not about this system (ADR 0028) |
| Reverse DNS / ASN | Out |  |  | Asks outside services about every address (ADR 0028) |
| Connection tracking | Out |  |  | Needs `CAP_NET_ADMIN` (ADR 0028) |
| Firewall hits | Out |  |  | Needs `CAP_NET_ADMIN`; the settings of the firewall come from firewalld (Security) (ADR 0028) |
| Wi-Fi and Bluetooth | R7 | Look | yes | Detail on the Wi-Fi gate: network name, frequency, signal and speed (nl80211, only if there is a radio); weak when the signal is faint. No Bluetooth |
| VPN tunnels | Out |  |  | Peers need `CAP_NET_ADMIN`; the tunnel is already a gate (ADR 0028) |
| Traffic control | Out |  |  | Default `fq_codel` everywhere; nothing to see |
| XDP and TC programs | R7 | Detail | yes | Detail on the gate: an XDP program filters packets here, and where it runs (rtnetlink). TC programs need `CAP_NET_ADMIN` |
| Netlink sockets | R7 | Detail | yes | Detail on the process: what it talks to the kernel about (`/proc/net/netlink`, matched by the inodes of its sockets) |

## Inter-process communication (done 7, open 0, out 7)

| Row | Where | Form | Done | Notes |
| --- | --- | --- | --- | --- |
| Anonymous pipes | M5 | Detail | yes | Who a process is connected to by pipes, in its inspector; the blocks in the City gates go, roads from the selected process since M6, step 6 (ADR 0028). Which end reads is left out |
| Named pipes (FIFOs) | M1 ride | Detail | yes | File type from `statx`. Who uses one is not shown: in `/proc/PID/fd` it is a path, not `pipe:[…]` |
| Unix domain sockets | M5 | Place | yes | City gates: one market hall, with each listening socket and those connected in its info panel (sock_diag peers, ADR 0035) |
| D-Bus system bus | R3 | Detail | yes | The well-known names a process owns (org.freedesktop.NetworkManager, ...), in its inspector; asked of the broker every 10 seconds, with systemd's units (ADR 0030). Not the unique names every connection has, nor who talks to whom |
| D-Bus session bus | Out |  |  | Out of reach for the sensor and the server (ADR 0028) |
| D-Bus messages live | Out |  |  | Needs root, and messages carry private data (ADR 0028) |
| System V IPC | Out |  |  | Rare on a modern desktop (ADR 0028) |
| POSIX shared memory | M1 ride | Detail | yes | Files in `/dev/shm` |
| POSIX message queues | Out |  |  | Practically unused on a desktop |
| memfd sharing | M3 ride | Detail | yes | What a process shares with whom, in its inspector; the town hall section goes (ADR 0028) |
| Event fds | M3 ride | Detail | yes | Counted per process. Who shares one can’t be seen: the kernel gives no number to tell them apart |
| fd passing | Out |  |  | eBPF, large, abstract (ADR 0028) |
| Futexes | Out |  |  | eBPF, large, abstract (ADR 0028) |
| PipeWire graph | Out |  |  | In the session of the user; who uses microphone and camera comes from Hardware (ADR 0028) |

## Kernel internals (done 15, open 0, out 5)

| Row | Where | Form | Done | Notes |
| --- | --- | --- | --- | --- |
| Version and build config | M2 ride | Place | yes | Reichstag, the house. Build options that protect have a bollard; the others are facts of the kernel |
| Loaded modules | M2 ride | Place | yes | Reichstag, a window each in the office building beside it: used or not, signed or not |
| Taint flags | M2 ride | Detail | yes | Reichstag, the kernel: every reason in words |
| Syscall gates | M4 | Place | yes | Twelve doors behind the columns of the Reichstag, by what the calls are for; the single calls are in the inspector |
| Interrupts | M2 ride | Place | yes | Fire station: a gate per device; calls between processors in the info panel. Not which device calls which processor |
| Softirqs | M2 ride | Detail | yes | Info panel of the fire station |
| Kernel threads | M3 | Look | yes | Reichstag, the lit windows of the house |
| Workqueues | Out |  |  | eBPF, large, abstract (ADR 0028) |
| Scheduler | R5 | Look | yes | With Run queue per CPU; the processors also tell whether a sched_ext program has taken over |
| Timers | Out |  |  | Abstract, and a long list only root can read (ADR 0028) |
| Kernel symbols | Out |  |  | Security-sensitive addresses, no visual |
| Loaded eBPF programs and maps | R1 | Detail | yes | With Loaded eBPF programs; maps as a count per process |
| Tracing infrastructure | Out |  |  | A list of tracepoints; meta, not system state |
| sysctl tunables | M2 ride | Look | yes | The hardening subset, on the wall; no full list (ADR 0028) |
| Kernel log | R3 | Look | yes | Through the journal (`dmesg_restrict` is 1, and `/dev/kmsg` would need `CAP_SYSLOG`): the keep is red while the kernel wrote errors in the last hour; warnings and errors counted, the last message in the inspector (ADR 0031) |
| Crashes and oopses | R3 | Detail | yes | On the keep: how many crash reports the kernel saved in pstore (still in `/sys/fs/pstore`, or kept by systemd-pstore in `/var/lib/systemd/pstore`), and whether the last was a panic or an oops, and when. From the header of each report's first part ("Panic#1 Part1"), so a crash counts once; the rest of the log stays unread. Root-only, read with `CAP_DAC_READ_SEARCH` |
| Livepatches | M2 ride | Place | yes | Reichstag, a scaffold each. Tested with made-up files only: no patch was at hand |
| Entropy and RNG | Out |  |  | Since kernel 5.18 there is no entropy count worth showing |
| Kernel memory use | M2 ride | Place | yes | Gasometer. The largest slab caches as a detail in R5 |
| Loaded firmware | R4 | Detail | yes | Detail on the device: disks, USB devices, GPU; the mainboard's on the Secure Boot tower. A block in the workshop per update that fwupd found, asked only while fwupd runs (it is never started) |

## Hardware and devices (done 17, open 0, out 4)

| Row | Where | Form | Done | Notes |
| --- | --- | --- | --- | --- |
| CPU topology | M2 ride | Place | yes | Power station: threads of one core stand side by side |
| CPU frequency and idle states | M2 ride | Look | yes | Power station |
| CPU caches | R4 | Detail | yes | On the processors: sizes, and which others share them |
| Hardware counters | Out |  |  | Needs `CAP_PERFMON` while running; abstract (ADR 0028) |
| Temperatures and fans | M2 ride | Place | yes | TV Tower. Haze and lighting come with the visual pass (M6) |
| Power and battery | M2 ride | Place | yes | Power station: ten containers and a post for charging |
| Energy use | R4 | Look | yes | Watts of the whole chip and of its cores, in the substation of the power station and on its power lines (RAPL, with `CAP_DAC_READ_SEARCH`) |
| GPU | R4 | Place | yes | A solar field per GPU at the power station (`/sys/class/drm/cardN`): lit as far as it is busy, with clock, VRAM and mapped RAM (GTT) and the displays it drives, where the driver tells (amdgpu); a GPU that sleeps is not woken to ask. Per process in the inspector: how busy it keeps the GPU now, its GPU time and graphics memory, from `/proc/PID/fdinfo` of `/dev/dri/*` (drm-usage-stats; schema `Activity.gpu_time`, `gpu_memory`). Its users are listed there when there is one GPU. Temperature and power are at the TV Tower (hwmon) |
| PCI tree | R4 | Detail | yes | In the info panel of the workshop, one hall for all devices (ADR 0035): one entry per device, named from udev's hardware database (`/run/udev/data`), with its kind, vendor and model; the bridge it is behind as a fact. Gray: no driver |
| USB tree | R4 | Detail | yes | In the info panel of the workshop (ADR 0035): one entry per device and per bus, with the kinds of its interfaces, its speed and the hub it hangs on. Names from the database, else what the device calls itself; never its serial number |
| Hotplug events | R4 | Look | yes | Devices appear and vanish within a second in the workshop and the storage quarter: a new one lights up, a removed one stays for ten minutes as a flat, gray plate. udev announces them over netlink once it has named them (`sd_device_monitor`, no right needed); the sensor then reads the devices again and compares (group "hotplug") |
| Device to driver to module | R4 | Detail | yes | On each PCI and USB device: its driver and the module of that, from the links in sysfs. Not clickable yet: the inspector has no links between facts (M6) |
| Input devices | R4 | Detail | yes | In the info panel of the workshop (ADR 0035): one entry per device, with its name and kind (moved from the inspector-only list); who reads them stays in Security |
| Camera and microphone | R4 | Detail | yes | First in the info panel of the workshop while a process has it open (ADR 0035), at most a few seconds late; the inspector names who (often PipeWire). From the links in `/proc/PID/fd` |
| Sound cards | Out |  |  | They appear in the workshop as devices anyway |
| Storage devices | R4 | Place | yes | Detail on the disk, in Storage: model, size, flash or spinning, how it is connected, and its controller in the workshop; no SMART (needs raw rights) |
| DMI / SMBIOS | Out |  |  | Machine identity, no visual |
| ACPI | Out |  |  | Root, abstract |
| IOMMU groups | R4 | Detail | yes | On each PCI device: its IOMMU group, and the other devices in it, which could reach each other's memory; "kept apart" when it is alone |
| Thunderbolt security | R4 | Look | yes | A bollard in front of the Reichstag, if the machine has Thunderbolt or USB4: whether new devices need approval, and whether the IOMMU shields memory |
| TPM | R4 | Detail | yes | On the Secure Boot tower: present, and which version |

## Time, logging and observability (done 8, open 0, out 0)

| Row | Where | Form | Done | Notes |
| --- | --- | --- | --- | --- |
| Uptime and load average | M2 ride | Look | yes | The trains of the Ringbahn: the more load, the more of them (ADR 0037, decided 2026-12-24). The numbers and the uptime are in the info panel of the power station |
| Pressure stall info | M2 ride | Detail | yes | Info panel of the power station |
| Clocks and time sync | R3 | Look | yes | A clock in the timetable, green when synchronized; offset, estimated and maximum error and the clock source in the inspector (`adjtimex`, which only asks; the unit drops `ProtectClock=`, which blocks asking too) |
| Journal | R3 | Look | yes | sd-journal with `CAP_DAC_READ_SEARCH`, the system journal only (ADR 0031): a unit says in its info panel how many errors and warnings it wrote in the last hour, with its last message; what has no unit (programs without a unit, stopped units) gets the section "Journal". Priorities warning and above; at most 200 places |
| Journal live stream | R3 | Look | yes | The same reading as Journal: marks come as entries arrive (at most once a second) and go after an hour. No ticker of messages |
| Scheduled jobs | R3 | Place | yes | In the timetable, with Timers; cron and at only if they exist (not on Fedora Atomic): how many jobs per file, which users have a crontab, never what a job runs |
| Core dumps | R3 | Look | yes | From systemd-coredump's entries in all journals (a user's crash is in the user's journal), since the boot began: the section "Crashes" in the town hall, one burnt-out house per program with how often and the last signal; the inspector of the program's file says it crashed. Program, signal, time, process and unit only; never the message, which holds the stack (ADR 0031) |
| Package changes | R3 | Detail | yes | In the shipyard: packages added on top of each image and taken out of it, and when each image arrived (the update); "updated" with the date of the last one on the quarter. From the origin files that `rpm-ostree status` reads too, not rpm-ostree's D-Bus: that daemon starts on demand and ends when idle, and asking every 10 seconds would keep it running. When an image was built is in the ostree commit (binary), and left out. No list of Homebrew |

## Desktop and session layer (done 3, open 0, out 5)

| Row | Where | Form | Done | Notes |
| --- | --- | --- | --- | --- |
| Wayland clients | M5 ride | Detail | yes | The people of the socket `wayland-0` in the market hall of the City gates (ADR 0035) |
| XWayland apps | R1 | Detail | yes | The X11 sockets are local sockets in the City gates with their clients; the inspector of a process says which display its windows use, and the safety check notes that X11 keeps no program apart from another |
| Windows and owners | Out |  |  | Needs a GNOME Shell extension; Wayland hides this by design |
| Desktop portals | Out |  |  | Session bus, out of reach (ADR 0028) |
| Flatpak apps | R2 | Place | yes | Running apps are compounds, with app ID and runtime. Changed 2026-12-23: every installed app gets a building (runtimes are in the info panel since ADR 0035), running or not, because they take much of the disk and nothing in the city said so (ADR 0034, done in M6, step 5) |
| Session services | Out |  |  | Session bus, out of reach (ADR 0028) |
| Media graph | Out |  |  | PipeWire, in the session of the user (ADR 0028) |
| Notifications | Out |  |  | Session bus, out of reach (ADR 0028) |

## Infrastructure after v1 (not inventory rows)

- fanotify (`FAN_MARK_FILESYSTEM`) plus server-side aggregation for the full 2.1M-entry city.
- An SELinux policy module for the sensor.

## Visual pass (M6, not inventory rows)

The style is Berlin (ADR 0033); what each row looks like is in [visual-design.md](visual-design.md). Collected here so nothing is lost:
lines from the kernel to the programs it starts, smooth growth and a better opening camera are done (2026-12-24). Bloom is dropped, because
it costs much and shows nothing ([todo.md](todo.md)). Fog with memory pressure comes after v1.

| Step | Content | State |
| --- | --- | --- |
| 1 | The style and how it is built (ADR 0033) | Done |
| 2 | Files as Berlin houses, measured up to a million | Done |
| 3 | A building for every kind of file | Done |
| 4 | The landmarks, one quarter at a time | Done, and built anew after the review of 2026-12-23 (ADR 0035): one center on the Spree, true to scale, with fewer and simpler things |
| 5 | Flatpak apps, runtimes and container images as summaries, one building each (ADR 0034) | Done: the quarter Apps, and the back of the Container terminal |
| 6 | Life: lit windows, glows, traffic, night and the time of day | Done: time of day, night, lit windows with warmer light for more work, three glows, roads from what is selected, moving landmarks (turbines, steam, fans, pumps, turntables, vans). No figures and no trains (2026-12-23) |
| 7 | The files: streets with lamps, parks, woods around the city, a million files at about 60 frames per second | Done |
| 8 | Folders as districts with uneven borders, and similar files as one house (ADR 0036) | Done |
| 9 | Small things: first look and tour, houses that rise and sink, lights from the kernel, a simpler picture for weak computers | Done |

**Never file by file**: the folders of Flatpak and of container images, system-wide and of the user. They hold about 780,000 entries
on the development machine, twice the city, named by hashes or shared between apps. **Always file by file**: everything else, also
`/etc`, `/boot`, the rest of `/var`, the ostree repository, `node_modules`, `.git` and caches, once a root contains them.
