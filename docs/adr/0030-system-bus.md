# 30. The sensor asks systemd over the system bus, with sd-bus

- Date: 2026-12-20
- Status: Accepted. Builds on [ADR 0015](0015-facts.md) (facts) and [ADR 0028](0028-fewer-stronger-rows.md) (track R3).
  Narrows a sentence of [ADR 0029](0029-compounds.md), see below.

## Context

Track R3 shows systemd's units: their state, their unit files, what they depend on, how they are locked in. Most of
that is in no file. `/run/systemd` holds a little (sessions, transient units), but the state of a unit, its
dependencies and its properties live in PID 1, which answers questions about them over D-Bus to every user. The same
holds for firewalld, rpm-ostree and fwupd, which ADR 0028 already plans to ask.

ADR 0029 said of Podman's socket that the sensor "should not talk to services at all". That was about a service of the
*user*: the rootless Podman socket is owned by the person whose data the sensor shows, Podman starts on demand when it
is called, and whatever answers on that socket could feed a program with `CAP_SYS_PTRACE` crafted text.

## Decision

**The sensor asks system services on the system bus, and nothing else.** "No input" (ADR 0018) stays a rule about
the server and the user: the sensor still reads nothing from either. It now also makes method calls to services that
run as root and own their names on the system bus, where the broker allows only them to own those names. It
asks questions that change nothing (`ListUnits`, `GetAll` on properties), subscribes to no signal and exports no
object. The bus's policy still lets anyone send a signal to its connection, and sd-bus keeps what arrives while a call
waits for its answer; so after every round the sensor processes that queue, which drops signals and answers method
calls with an error. Nothing piles up. The user bus stays out of reach, as decided in ADR 0028.

**sd-bus from libsystemd.** The sensor already runs where systemd runs, and libsystemd is on every such host. It
authenticates, checks every message against its signature and enforces the limits of the D-Bus specification before the
sensor reads a typed value from it. Our code only walks typed values, and skips a property that comes with another type
than systemd gives it. That walk is tested against a fake systemd that sd-bus serves on the other end of a socketpair,
including properties of the wrong type; there is no fuzz target of our own, because the bytes are parsed by libsystemd,
which systemd fuzzes itself.

Alternatives: a D-Bus client of our own, as for netlink (ADR 0024): D-Bus has authentication, a type system with
nested variants and a broker's rules, which would make it the largest parser in the sensor, for nothing to learn that
netlink didn't teach. sdbus-c++ would hide the same calls behind a wrapper, and GDBus would bring GLib.

**Units have a thread of their own**, not a fact reader, because they keep state. Every 10 seconds one `ListUnits` call
(about 50 ms for 566 units) gives name, description and state. The properties of a unit (about 1 ms each) are read
when it appears, when its state changes, and every 5 minutes, so a changed unit file shows. Reading all of them every
time would cost systemd half a second each round. While the bus can't be reached, the thread tries again each
round, says so once in the log, and sends no units. The city works as before.

**What is sent**: services and scopes that are there, and every unit that failed, as the fact group `units` with the
unit's name as the item (ADR 0015). Targets, devices, mounts and stopped units are left out (ADR 0028). The browser
puts a unit's facts on the town hall building of its control group, whose name is the unit's name. Units without
processes (failed, or done at boot) get a section of their own.

**How a service is locked in** comes from the properties of its `Service` interface, read with the others: who it
runs as, and 22 protections that `systemd-analyze security` also looks at (no new privileges, a read-only system, its
own `/tmp`, filtered system calls, fewer rights, ...), each on or off, plus its rights and the devices it may open. The
sensor names them; the browser judges: well locked in with two thirds of them on, partly with a third. Each counts the
same. `systemd-analyze` weighs them, but its weights live in its source and change between versions; a share is
something a reader can check by counting. The safety check counts a well locked-in service as a limit on root.

**Logins come from logind** on the same bus, in the same round: `ListSessions`, then the properties of each session
(kind, class, seat, remote host, PAM service, start). logind also writes them to `/run/systemd/sessions`, but those
files begin with "This is private data. Do not parse." The bus is its promise; the files are not.

## Consequences

- The sensor links libsystemd (dynamically: it is part of the host, like libbpf). Only the sensor and the tests link
  it, not the server.
- The bus needs nothing new in the sensor's unit: `AF_UNIX` is allowed, and with `--view-of 1` it sees the host's `/run`,
  where the bus socket is. The clock of the timetable does: `adjtimex()` with no mode set only asks whether the clock is
  synchronized and how far off it may be, but `ProtectClock=yes` blocks the call altogether. So the unit allows
  `clock_adjtime` (the system call that glibc's `adjtimex()` makes) and turns `ProtectClock=` off; setting the
  clock still needs `CAP_SYS_TIME`, which its bounding set leaves out.
- Timers are read every round, not only on a change of state: when a timer elapses next changes while it stays
  "waiting". Eight timers cost about 8 ms.
- systemd's answers are about the whole system and contain no secrets. Unit descriptions and paths are untrusted text
  in the browser, like every name.
- Socket units are shown too (2026-12-20): what they listen on (`Listen`, `a(ss)`) and what they start (`Triggers`),
  read on a change of state like a service's lock. The browser puts them on the door or Unix socket they made. The
  boot's phases come from the manager's monotonic timestamps (`FirmwareTimestampMonotonic`, ...), read each round until
  `FinishTimestampMonotonic` is set and then never again, since a boot doesn't change once it is over.
- Bus names come from the broker in the same round (2026-12-20): `ListNames`, then
  `GetConnectionUnixProcessID` for each well-known name; 28 names take about 1 ms. The browser shows them on the
  process that owns them. Unique names (":1.42") and who sends what to whom stay out.
- The firewall comes from firewalld in the same round (2026-12-20): the active zones and the default one
  (`getActiveZones`, `getDefaultZone`, `getZoneSettings2`) and the ports of the services they let in
  (`getServiceSettings2`); about 40 ms, since firewalld is written in Python. firewalld can be started by the bus on
  demand, so these calls are sent with auto-start off: asking never starts a firewall that someone stopped. Without
  firewalld the group is empty, and the browser says that nothing is known about a firewall, not that there is none.
  Server editions of Fedora show the zones to everyone but their rules only to an administrator (polkit, found 2026-12-23).
  There the zone says "rules: hidden", and no door counts as closed. Reading firewalld's files as root instead was not
  taken: the administrator of that system decided who may know.
- rpm-ostree is not asked (2026-12-20): its daemon starts on demand and ends when idle, so a question every 10
  seconds would keep it running for nothing. Its origin files (`/ostree/deploy/*/deploy/*.origin`), which anyone may
  read, say which packages each image adds or removes. fwupd will be asked over the bus, with its own decision about
  what is sent, and the same care not to start it.
