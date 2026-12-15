# 8. Frontend: plain Three.js + TypeScript + Vite; layout computed in the browser

- Date: 2026-12-15
- Status: Accepted

## Context

Graphics are a means to an end in this project: most of the time should go into C++ and Linux,
while the city still has to impress. The city shows 300k entities in M1 and up to 2.1 million
later. It changes live, so buildings must not jump around when one file grows.

## Decision

- **Plain Three.js with TypeScript (strict) and Vite.** One `InstancedMesh` per building class with
  per-instance color and height, fog and bloom (`EffectComposer`), SDF labels on hover
  (troika-three-text), MapControls, a small vanilla-TS UI with Tweakpane.
- **Source layout** in `web/src/`: `net/` (WebSocketSource and RecordingSource behind one
  interface), `protocol/` (generated code plus a bounds-checked frame reader), `store/` (struct of
  arrays in typed arrays), `layout/` (pure TypeScript, no DOM), `scene/`, `ui/`, `sanitize/`.
- **Layout is computed in the browser**: an ordered treemap per district with children sorted by
  name; weight = descendant count quantized into log2 buckets; height = log(size). A district is
  laid out again only when a bucket changes.
- **Lenses and inspector**: one generic mechanism colors the city by any attribute or predicate,
  and one panel lists every attribute of the clicked entity, so each additional inventory row is
  cheap to show.
- Store and layout move into a Web Worker when profiling shows the need (expected in M3).

## Alternatives considered

- **React Three Fiber**: quick scaffolding and good UI panels, but adds React's mental model while
  the hot path (instance updates) stays imperative anyway.
- **Layout in the collector**: one layout for every client and faster C++, but each size change
  would cascade position updates into the stream and into recordings, and every renderer would
  be forced into the same layout.
- **Squarified treemap**: better aspect ratios, but it reshuffles after small changes, so a live
  city would jump.
- **WebGPU renderer**: attractive, but WebGL2 is the most robust choice on Linux browsers today;
  revisit later.

## Consequences

- The protocol stays semantic (what exists), never positional (where it is drawn).
- JavaScript layout time at 300k+ entities must be measured; M1 includes a synthetic 1M-entity
  recording for that.
- Another skin (for example the reef from the inventory) can use a different layout without
  touching the collector.
