# 5. Concurrency: Asio/Beast with C++20 coroutines and a single-writer model

- Date: 2026-12-15
- Status: Accepted. Threads for filesystem scans and inotify amended by [ADR 0013](0013-live-filesystem-source.md),
  threads for facts added by [ADR 0015](0015-facts.md)

## Context

The collector waits on many kinds of file descriptors: TCP sockets (WebSocket clients), inotify,
netlink sockets, the BPF ring buffer's epoll fd, and timers for pollers. It also does blocking
work (scanning a filesystem with `getdents64` and `statx`). Learning modern C++ concurrency,
including coroutines, is an explicit project goal.

## Decision

- **Boost.Asio + Boost.Beast with C++20 coroutines (`asio::awaitable`)** for all I/O, from M0.
  Every kind of fd is awaited the same way (`stream_descriptor::async_wait` for inotify, netlink
  and the ring buffer), and protocol state machines (auth → subscribe → stream) read as
  straight-line code.
- **Threads in the server** (the sensor mirrors this):
  - `net`: one `io_context` thread for sessions and fd sources; more threads with per-session
    strands only when measured.
  - `model`: its own `io_context`; the only thread that writes the world model. Sources post
    batches to it. A 30 Hz `steady_timer` applies them, encodes one frame and fans it out as
    `shared_ptr<const Bytes>`.
  - `scan`: a pool of `std::jthread` workers with `stop_token` for blocking filesystem scans.
  - `record`: writes recordings; never blocks the model.
- **One writer** for the world model: no locks on state, and a deterministic fold that replay
  tests depend on.

## Alternatives considered

- **Callbacks** (plain Asio, libwebsockets, uWebSockets): no coroutine learning, control flow
  scattered across handlers.
- **Threads with blocking I/O first, coroutines later**: gentler start, but the I/O layer would be
  rewritten once.
- **An own coroutine runtime on epoll or io_uring**: maximum learning, too much time for the
  budget.
- **Shared state behind mutexes or concurrent maps**: contention and nondeterministic
  interleavings that replay tests can't pin down.

## Consequences

- A steep start in M0: Asio's completion tokens, executors and coroutine lifetimes.
- Long compile times from Asio/Beast headers; ccache and a precompiled header help.
- The posted queue into the model thread can later be swapped for a hand-written lock-free MPSC
  ring, as a measured performance exercise.
