# 22. System calls are counted by the kernel, if asked for

- Date: 2026-12-17
- Status: Accepted. Builds on [ADR 0020](0020-ebpf.md); the numbers travel as facts ([ADR 0015](0015-facts.md)).

## Context

Everything that a program wants from the kernel is a system call: the gates of the citadel. Linux doesn't count them anywhere.
A desktop makes some ten thousand per second, a build some hundred thousand. So whatever counts them must do nearly
nothing, because every program pays for it with every call.

## Decision

**An eBPF program at the tracepoint `sys_enter` adds 1 to a number** (`bpf/syscalls.bpf.c`). It knows which call it is, and
nothing about who made it or with which arguments. Those can contain file names and secrets, and they stay where they are.

**Off, unless asked for**: `just sensor-up syscalls`, or `--syscalls`. It costs 54 ns per call (306 instead of 252 ns, measured in a
VM), for all programs of the system and also while nobody looks at the city: attaching the program later would need
the rights that the sensor has given up by then.

**The counters are memory that the kernel and the sensor share**, a row for each processor. Reading them is no system call, and
works without any rights. No processor has to wait for another one.

**32-bit programs have a gate of their own.** Their numbers mean other calls: 1 is `write`, but for them it is `exit`.

**The names are in our code** (`syscall_names.hpp`), together with what a call is for. The kernel only knows numbers. One that is
missing is shown with its number instead of being left out.

## Alternatives considered

- **A map of the kind "per-CPU array"**: made for this, but reading it is a `bpf()` call for each number, and every count
  goes through a function to find its place.
- **A program for every kind of call**, attached to single calls: nothing to pay for the others. But then the gates show only what
  somebody thought of before.
- **`perf stat` or ftrace**: the same tracepoint, and more work for each call. ftrace needs root's file system for it.
- **Always on**: see the cost. A program that makes a million calls per second would be 5% slower, and nobody would
  know why.

## Consequences

- The sensor itself and the server are counted too. They make some thousand calls per second.
- Reading the time hardly ever needs a system call (the vDSO answers), so its gate says less than one would expect.
- Who makes the calls is not known. That is track T4.
- Only x86-64: which programs are 32-bit, and the numbers of old calls, differ elsewhere.
