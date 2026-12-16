# Protocol schema

`procpolis.fbs` is the contract between the collector, the browser, recordings and tools
(ADR 0004). C++ code is generated at build time; TypeScript code with `just gen`. Generated code
is never edited and never committed.

`sensor.fbs` is spoken only between the sensor and the server (ADR 0018). Both are built from the same files, which the
first message proves, so the rules below don't apply to it.

## Evolution rules

Recordings must stay replayable, so the schema only ever grows:

1. Add fields **only at the end** of a table.
2. Never reorder, rename or remove a field. Mark it `(deprecated)` instead.
3. Add enum values and union members only at the end; never reuse a number.
4. Never change a field's type.
5. No 64-bit integer *columns*: the TypeScript runtime reads them one BigInt at a time. Use
   `double` (exact below 2^53) or two 32-bit columns.
6. Linux names (paths, process names) are `[ubyte]`, never `string`: they need not be UTF-8.
7. A scalar field that holds bit flags has an integer type (`ubyte`), not the enum's. An omitted
   field means 0, but flatc's TypeScript code returns the first flag for an enum type.
8. A column that is missing holds zeros: the recording is older than the column. Every reader applies
   this rule, so 0 must always be a sensible "unknown" or "none" for a new column.
9. A breaking change needs a new `protocol_version` and an ADR.

`Hello.schema_hash` carries the first 64 bits of the SHA-256 of `procpolis.fbs`, so a client
can tell whether it was built from the same schema as the server.

## Message flow

```text
client                                   server
  │ ── WebSocket upgrade (Origin, Host) ──► │  checks Origin and Host
  │ ── Message{Auth{token}} ──────────────► │  5 s deadline, constant-time compare
  │ ◄────────────── Message{Hello} ──────── │  only after successful auth
  │ ◄── Message{Frame{flags=Keyframe}} ──── │  repeated, at most 1 MB each
  │ ◄── Message{Frame{flags=Keyframe|KeyframeEnd}} ── │  last part of the full state
  │ ◄── Message{Frame{flags=0}} ─────────── │  changes, at most 30 per second, none when idle
```

A live frame holds entities that are new or different (`fs_creates`, always complete) and the IDs of
those that are gone (`fs_deletes`). A client that reads too slowly gets no more live frames; once it has
caught up, a new keyframe replaces everything it knows.

Every message is a size-prefixed FlatBuffer with the file identifier `PPOL`.
