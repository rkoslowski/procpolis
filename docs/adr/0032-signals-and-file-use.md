# 32. The kernel reports signals, OOM kills and, if asked for, the use of files

- Date: 2026-12-21
- Status: Accepted. Builds on [ADR 0020](0020-ebpf.md) and [ADR 0021](0021-pulses.md); the switch for files is like the one of
  [ADR 0022](0022-system-calls.md).

## Context

Three questions about a process have no answer in `/proc`: who sends it signals, whether the kernel ended it because memory ran
out, and which file it reads at this moment. `/proc/PID/status` shows signals that are waiting, never who sent them. An OOM
kill looks like any other SIGKILL. `/proc/PID/fd` shows what is open, and `/proc/PID/io` how much is read, but not from what.

## Decision

**Two more eBPF programs, each with a ring buffer of its own.** If one can't be loaded, the others still work, and a flood
of one kind can't push out another.

**Signals** (`bpf/signals.bpf.c`, always on): the tracepoint `signal_generate` tells who gets which signal, and who sends it.
Left out in the kernel: SIGCHLD (the end of a process is reported better), what a process sends to itself, timers, and
signals that are ignored. The sender counts only if the signal says that a process sent it. For the others, the current process is
whoever happened to run, and blaming it would be wrong.

**OOM kills**: the tracepoint `mark_victim`, in the same program. Kernels before 6.8 pass a number there instead of the
process; the verifier then refuses this part, and the sensor loads the rest without it.

**The use of files** (`bpf/accesses.bpf.c`): a program at the entry of `security_file_permission`, where the kernel asks before each
read and write whether it is allowed. **Off, unless asked for**: `just sensor-up files`, or `--accesses`. It runs at every
read and write of the whole system. The kernel says the same process, file and direction only once per second, so the city learns
that it goes on, and not how much. Measured in a VM: about 0.2 µs more per `read()`, which takes about 0.55 µs there.

**They are pulses, not state**, each with its own limit per frame (200 signals, 1,000 files). Signals over the limit are counted.
Uses of files are not: they are said again a second later.

**Files are found by path and inode**, as with the start of programs (ADR 0020), because the kernel names devices
differently than `stat()`. A path in a container leads to another inode or nowhere, and is then left out.

## Alternatives considered

- **`signal_deliver`**: says when a process handles a signal, but not who sent it.
- **kprobe on `vfs_read` and `vfs_write`**: misses `sendfile()`, `copy_file_range()` and `io_uring`, and is no more stable.
- **fanotify**: made for this and reports files by itself, but needs `CAP_SYS_ADMIN`, which was declined.
- **Every read and write with its size**: a desktop makes thousands per second. `/proc/PID/io` has the sums.
- **OOM kills from the journal**: the kernel writes them there too, but as text for people, a moment later, and only for those who
  may read it.

## Consequences

- The city shows the last signals of processes that are there. When one ends, they are forgotten, so who ended it is seen only
  for a moment.
- Recordings then also contain who read which file, second by second. The redaction tool of M6 must know that.
- Memory-mapped files, such as libraries, are read without a call. They don't light up; the inspector lists them for each process.
- `security_file_permission` is a function inside the kernel and no promise. If a kernel doesn't have it, the sensor says so and
  goes on.
- The sensor needs no new right: it loads these programs together with the others, before it gives up `CAP_BPF` and `CAP_PERFMON`.
