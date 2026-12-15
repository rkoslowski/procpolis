# 3. Event model: frames, state changes vs pulses, keyframes, entity IDs

- Date: 2026-12-15
- Status: Accepted. [ADR 0013](0013-live-filesystem-source.md) sends mounts as a table, not as entities;
  [ADR 0014](0014-recordings.md) compares states as text, not as a hash

## Context

The inventory decides on a live-first, event-sourced design: pollers emit diffs, event sources
emit directly, a new client receives the current state as a burst of events, and the stream can
be recorded and replayed. It also asks for coalesced updates for slow clients and for stable
entity IDs (PID + start time, dev + inode).

Two of these collide: if every single event carries a sequence number and a slow client receives
coalesced updates, the client no longer sees the same sequence. The machine also has about
2.1 million filesystem entries, 130k of them hard-linked, so identity needs care.

## Decision

- **Entities** have a kind (Dir, File, Mount; later Process, Link, Interface, Socket, ...) and a
  `u32` ID assigned by the model, never reused within one stream. Natural keys (dev + inode,
  PID + start time) are attributes and live in a key → ID index.
- **Files are inodes.** A file is placed at the first path seen; further hard-link names become
  alias links. A rename changes parent and name, keeps the ID, and the building moves.
- **Two kinds of change**:
  - *State changes*: create, set attributes, delete. Only the last value counts, so they can be merged.
  - *Pulses*: short-lived events (an exec flash, a denial, syscall counts). They are summed into
    counters per tick, or dropped with a dropped-count when a client falls behind.
- **Frames are the unit of sequencing.** Every 30 Hz tick produces at most one frame:
  `{tick, mono_ns, wall_ns, flags}` plus column batches. Tick numbers only increase. A coalesced
  frame covers a range of ticks and sets a flag.
- **Keyframe** = the whole state at tick N as create batches, split into messages of at most 1 MB.
  It is built on the model thread between ticks, so "keyframe at N, then live frames from N + 1"
  is consistent by construction.
- **Invariants**, tested from M1 on:
  1. fold(frames 0..M) = state(M)
  2. keyframe(N) + frames(N+1..M) = state(M)
  3. applying a coalesced frame = applying the frames it replaced
  4. the C++ model and the TypeScript store produce the same state hash

## Alternatives considered

- **A sequence number per event**: incompatible with coalescing; a slow client would need every
  event or a full resync.
- **Natural keys on the wire**: larger messages, two kinds of key per entity type, and inode
  reuse would silently merge a deleted file with a new one.
- **Snapshot-on-demand by copying the model to another thread**: avoids stalling the model, but
  costs a full copy every time. Building the keyframe between ticks is measured first.

## Consequences

- Clients see gaps in tick numbers when coalesced; that is expected, not an error.
- IDs are only stable within one stream. A collector restart starts a new stream with a new
  keyframe; recordings are self-contained.
- Hard links are correct from the start; rendering extra names waits until after v1.
