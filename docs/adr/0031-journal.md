# 31. The sensor reads the journal with sd-journal: warnings, errors and core dumps

- Date: 2026-12-20
- Status: Accepted. Builds on [ADR 0015](0015-facts.md) (facts), [ADR 0019](0019-the-view-of-pid-1.md) (the
  sensor's view and rights) and [ADR 0028](0028-fewer-stronger-rows.md) (track R3).

## Context

Four rows of track R3 come from the journal: the journal itself (which unit or program complains), its live stream,
the kernel's log, and core dumps. The kernel's log has its own interface, `/dev/kmsg`, but Fedora sets
`dmesg_restrict` to 1, so reading it needs `CAP_SYSLOG`. journald keeps the kernel's messages as well, in files that
belong to root and the group `systemd-journal` (mode 0640). The sensor already has `CAP_DAC_READ_SEARCH`, which lets it
read them.

On this machine, the system journal of one boot held 67,362 warnings and errors, 30 of them in the last hour. Core
dumps of the user's programs are not in the system journal at all: journald files an entry about a crash in the journal
of the user whose program crashed (`user-1000.journal`).

## Decision

**sd-journal from libsystemd**, which the sensor already links (ADR 0030). It reads journald's files, which are
indexed, compressed and rotated, through memory maps. Reading them with our own code would mean a parser for a binary
format that journald changes over versions, for nothing the city needs. `journalctl --output=json` as a child process
would bring a second program into the sensor, which runs nothing else.

**What is read**:

- Warnings and errors (priority 0 to 4) of the **system journal only**, from an hour ago on. The users' own journals
  hold what their apps say, and stay out.
- Core dumps of **all journals**, since the start of this boot: only the entries of systemd-coredump (its `MESSAGE_ID`),
  and of them only the program, the signal, the time, the process ID and the unit. Not the message, which contains the
  stack of the crash, and nothing else from the users' journals.

**Where an entry shows**: the kernel's messages at the keep; an entry that systemd wrote about a unit (`UNIT=`, such as
"Failed with result ...") at that unit; any other at the unit whose process wrote it, or at its program. The browser
puts them on the town hall building of the unit; what has no building gets a section "Journal". A place is red while it
has errors in the last hour; warnings alone are counted, not colored.

**What is sent**: the fact group `journal`, per place the number of errors and of warnings in the last hour, the last
message (cut to the length of a fact), its priority and time; the group `crashes`, per program how often it crashed
since the boot began and how the last time ended. Both whenever something came, at most once a second, and once a
minute so that marks older than an hour go.

**Bounded**: at most 200 places (the one that was quiet the longest makes room), 100 programs, and 1000 entries counted
per place within the hour, then "at least". A storm of messages must not fill the sensor's memory.

No fuzz target: the bytes are parsed by libsystemd. The rules (where an entry shows, the window, the limits, core
dumps) are a class of their own with unit tests; the reading itself is tested in the service test, in the container
and the VM, which have a real journald.

## Consequences

- Journal messages can contain personal data: paths, names, addresses. They are shown only to whoever holds the token,
  and land only in the user's own recordings (mode 0600), like command lines. The redaction tool (M6) has to cover the
  group `journal` before a recording is shared. The sensor never writes them to its own log.
- Paths of crashed programs are paths in the program's own view: a Flatpak app's is under `/app`. Those find no
  building, and are shown in the section "Crashes" by name.
- The live stream is the same reading, not a ticker of messages: marks come and go as entries arrive (ADR 0028).
- The service test writes a warning with `logger`, and in the VM crashes a shell. Not in the container: the kernel
  hands a core dump to the handler named in `core_pattern`, which is that of the host, so the crash would land in the
  journal of the machine that runs the test.
