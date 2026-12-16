# 14. Recordings: the stream of a client, written to a file

- Date: 2026-12-15
- Status: Accepted. Amends [ADR 0009](0009-recording-format-and-demo-privacy.md) (format) and
  [ADR 0003](0003-event-model.md) (how invariant 4 is tested)

## Context

ADR 0009 planned a file format of its own: a header with magic, schema hash and start time, frames, a
keyframe every 10 seconds or 4 MB, gap markers and a footer index. Since then the live stream exists,
and a keyframe of the development machine turned out to be about 30 MB. With the 4 MB rule, a
recording would be keyframes and little else.

## Decision

- **A recording (`.ppr`) holds exactly the messages a client receives**: Hello, a keyframe, then live
  frames, each with its size prefix. Nothing is added.
  - Hello is the header: protocol version and schema hash. `PPOL` in every message is the magic. Each
    frame carries its time.
  - Every message is a multiple of 8 bytes long, so all of them are aligned in a mapped file.
- **The recorder is a client without a network.** It has the same outbox as a browser, a larger limit,
  and a thread of its own, so a slow disk never holds up the model. If it falls too far behind, it
  gets a fresh keyframe like everybody else. The jump in the tick numbers marks the gap.
- **A new keyframe is due when the changes since the last one have outgrown it** (and at least 1 MB).
  So keyframes at most double the size, and a reader never has to apply more than about one keyframe's
  worth of changes after a jump.
- **No footer.** Jumping from one size prefix to the next finds every keyframe without decoding
  anything, and a file without a footer is complete at any moment: after a crash or a full disk
  everything up to the last whole message is usable.
- **Recording starts when the first scan is done**, so it begins with a complete city.
- **The file belongs to its user only** (mode 0600), and an existing file is never overwritten.
- **The source leaves the recording out of the city.** If it lies in a watched folder, each recorded
  change would otherwise change the file, which is the next change to record.
- **`procpolis-inspect`** replays a file and reports what is in it. At every keyframe in the middle it
  compares the state built from the changes with the state the keyframe contains. So every recording of
  a real system also tests invariant 2 of ADR 0003.
- **Canonical text instead of a state hash.** `procpolis-inspect --canonical` prints the final state, one
  line per entity, sorted by ID. Tests compare the C++ and the TypeScript state through this text: when
  they differ, the test shows where. A hash of the text (FNV-1a, not a security feature) is printed by
  the server at shutdown and by `procpolis-inspect`, to compare large recordings at a glance.
- **A column that is missing counts as zeros**, in both readers. A schema that has grown can then read
  older recordings. The recording in `tests/fixtures/` is not generated again when the schema
  grows, so it tests exactly this.

## Alternatives considered

- **The planned format**: a header and a footer mean two more structures to specify, verify and fuzz,
  for information the stream already carries.
- **SQLite**: indexed and robust, but a second data model next to the stream, and a dependency in the
  browser.
- **Compression while recording**: about a quarter of the size, but seeking then needs blocks. The
  demo compresses the finished file instead (ADR 0009).
- **Reading the file with `read()`** instead of `mmap`: no risk of SIGBUS when someone truncates the
  file meanwhile. Accepted, because only a command-line tool maps files.

## Consequences

- The browser can feed a recording to the decoder of the live stream unchanged.
- A recording grows by 30 MB at once on the development machine, before anything has changed.
- The recording is missing from the city while it is written. This is documented, not shown.
