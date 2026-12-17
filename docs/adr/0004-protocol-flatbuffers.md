# 4. Protocol: FlatBuffers with column batches

- Date: 2026-12-15
- Status: Accepted. Facts are detailed in [ADR 0015](0015-facts.md)

## Context

The protocol schema is the contract between collector, browser, recordings and any future
renderer. It carries large bursts (a 300k-entity keyframe) and many small deltas. Two kinds of
untrusted input pass through it: client messages arriving at the server, and recording files
loaded in the browser or in tools.

## Decision

- **FlatBuffers**, schema in `schema/procpolis.fbs`, file identifier `PPOL`.
  `Message { union: Hello, Auth, Subscribe, Frame, Error }`. Hello carries the protocol version
  and a schema hash.
- **Column batches (struct of arrays)** per entity kind: `ids:[uint32]`, `parents:[uint32]`,
  `sizes:[double]`, ... and names as one `[ubyte]` blob with `name_offsets:[uint32]`. In
  TypeScript, FlatBuffers exposes scalar vectors as zero-copy typed arrays, so a large keyframe
  decodes in milliseconds, and the columns mirror the C++ model.
- **No 64-bit integer columns.** The TypeScript runtime has typed-array views for 8-, 16- and
  32-bit integers and for floats, but reads `[long]`/`[ulong]` one BigInt at a time. Sizes are
  therefore `double`, which is exact for every value below 2^53 (8 PiB). Single 64-bit values
  outside columns (tick numbers, timestamps) stay `ulong`/`long`.
- **Facts**: rare, global information (kernel version, lockdown, meminfo, temperatures) travels in
  one generic key-value batch. A new fact needs no schema change.
- **Names are bytes**, never `string`, because Linux names are not guaranteed to be UTF-8.
- **Messages are size-prefixed**, which also makes recordings seekable without parsing them.
- **Client → server**: Auth, Subscribe and Ping only, at most 4 KiB, always run through the
  FlatBuffers Verifier before use.
- **Evolution rules** (in `schema/README.md`): add fields only at the end of a table, never
  reorder or remove (deprecate instead), add enum values only, and clients ignore batches they
  don't know.
- `flatc` generates C++ at build time and TypeScript with `just gen`. The npm `flatbuffers`
  runtime is pinned exactly in `web/package.json`. npm publishes fewer releases than `flatc`
  (at the time of writing: flatc 25.12.19, npm 25.9.23), so CI checks that both share the same
  major version, which is what the TypeScript runtime's API follows.
- The C++ runtime is used header-only. Fedora ships it only as a shared library, which the host
  doesn't have; the builder and verifier need no library code.

## Alternatives considered

- **Protobuf**: smallest wire format and the best tooling (protobuf-es, libprotobuf-mutator for
  structure-aware fuzzing). But a heavy C++ library (abseil), and parsing always copies.
- **Cap'n Proto**: excellent C++ library, but weak and poorly maintained TypeScript support,
  which is a risk for the browser side.
- **A vector of per-entity tables instead of columns**: easier to write, about 3x larger, and
  one object per entity to decode.

## Consequences

- The FlatBuffers builder API is awkward (objects are built inside out).
- The TypeScript runtime has no verifier; the browser's frame reader checks bounds itself and
  drops malformed frames.
- Schema evolution must follow the rules strictly, or old recordings stop replaying.
