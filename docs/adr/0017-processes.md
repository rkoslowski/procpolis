# 17. Processes: entities that are read again and again

- Date: 2026-12-16
- Status: Accepted. Details the processes of [ADR 0003](0003-event-model.md), amends the threads of
  [ADR 0005](0005-concurrency-asio-coroutines.md). Amended by
  [ADR 0023](0023-plain-until-the-data-is-there.md): they are not drawn as figures any more

## Context

M3 brings the inhabitants of the city: about 570 processes on the development machine, half of them threads of
the kernel. Four observations shape the design:

- The kernel reuses PIDs, so a PID alone identifies nobody.
- Who a process is hardly ever changes. What it uses changes all the time.
- Reading one file of every process takes 1 to 4 ms. There are about ten files of interest.
- A process can end at any moment, also between two reads.

## Decision

- **A process is an entity with an ID from the model.** The sources identify it by PID and start time. Its ID comes
  from the same counter as those of files, and is never used again.
- **Two messages.** `Process` is a table with what hardly changes, sent when it does. `ProcessStats` has columns with
  what always changes, sent after every pass, for those processes that used anything. A pass is sent even if it
  is empty, because "nobody used anything" is news about those that did before.
- **Processor time is sent as a sum**, with the time of the pass, for the reasons given for facts (ADR 0015).
- **Links are IDs that are looked up again whenever something changed**: the parent by its PID, the program by device,
  inode and birth time of `/proc/PID/exe`. For 600 processes that takes microseconds, and no link can become stale
  when a program is replaced by an update or a parent ends.
- **Twice a second, one file per process** (`stat`). The other files are read when a process is new, when its name changes
  (which happens when it starts another program), and every five seconds for everyone, spread over ten passes.
- **The directory of every process stays open.** Once a process has ended, reading through it fails. With a path per file,
  the kernel could hand the PID to another process between two reads, and the two would be mixed up.
- **A failed pass is no pass.** If the collector can't look at all, for example because it has too many open files, it
  reports nothing. Otherwise everyone would seem to have ended.
- **What the collector may not see is marked** (`Hidden`), never left out silently.
- **Command lines are cut off after 4,096 bytes.** They can contain secrets. They go to whoever holds the token and
  into recordings that only their owner can read, never into a log. Sharing a recording needs the redaction tool (M6).
- **A thread of their own**, so that neither a slow sensor nor a large scan delays the processes.

**Added on 2026-12-17**, with the rights and activities of processes:

- **Rights travel with `Process`**, because they hardly ever change. **What a process has done and has open is a third
  table, `Activity`**: disk traffic, context switches, open files by kind, shared memory, names of threads. It costs
  far more to read than `stat`, so it is read every five seconds at most, and only for those that have used a processor
  since. Each carries the time of its own reading, so that the browser can compute rates.
- **Who has used nothing for five seconds is looked at every two seconds**, until that changes. That is most of them.
- **Hidden is not zero.** What the sensor may not see is missing in the message, and the browser says so.

## Alternatives considered

- **Processes as facts**: no new tables, but 600 processes with 15 values each would be sent twice a second, and a fact
  can't refer to a file.
- **Ten passes per second**, as first planned: five times the cost, and a compiler that runs for 20 ms is still
  missed. M4 sees every start and end through eBPF.
- **The netlink proc connector**: reports starts and ends, but needs `CAP_NET_ADMIN` and drops messages under load.
- **`pidfd_open`** against reused PIDs: made for signals and waiting. Files can't be opened through it.
- **Opening the files anew each time**: no open descriptors, but three times the work for `stat`.

## Consequences

- Two open descriptors per process. The server raises its limit anyway (ADR 0013).
- Programs that run for less than half a second are mostly missed until M4.
- Measured on 2026-12-17 with 574 processes, 161 control groups and 347,000 files, on a desktop in use: the sensor needs 2.1%
  of one processor and the server 0.2%. Reading processes takes 0.9%, their activities 0.5%, control groups 0.4%, other
  facts 0.3%. The goal was less than 2%. The first thing to give up would be looking at open files every five seconds.
- The collector reads the memory of other processes for their command lines. A process that is stuck in the kernel
  can block that, as it blocks `ps`. Only the thread for processes would wait.
