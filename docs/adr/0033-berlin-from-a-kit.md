# 33. The look: Berlin of today, from a kit that code builds

- Date: 2026-12-22
- Status: Accepted, in part replaced by [ADR 0035](0035-a-center-on-the-spree.md) (size and place of the landmarks). Ends the plain phase of [ADR 0023](0023-plain-until-the-data-is-there.md) and takes up its direction for M6

## Context

All data is there (R1 to R7), so the city can get its looks. Several styles were tried in throwaway pages: a universe of
planets, Tokyo, cyberpunk, and Berlin twice. The user chose the second Berlin on 2026-12-22.

That sample draws 13 buildings with 1.6 million triangles, at 55 to 60 frames per second on an integrated Radeon 780M. The
real city has 300,000 files, some have a million. So the question is not only how it looks, but how much of it can be drawn.

## Decision

**The city is the Berlin of today.** Each kind of file is a kind of building, in five sizes. Each quarter has a landmark of
its own. Which is which is in [docs/visual-design.md](../visual-design.md).

**One meaning per visual channel.** Shape says what something is, size how big it is, lit windows that something is going on,
a short glow that something just happened, a mark on the roof that something is special and stays. No channel gets a second meaning.

**Code builds the models** (`web/src/scene/kit/`), and formulas in the shader draw their surfaces: brick, plaster,
roof tiles, the rooms behind the windows. No model files and no photo textures.

**Three levels of detail, chosen by distance.** Every file always has a box, as today: one draw call for the whole city, with roof
and windows drawn by the shader. The nearest files get a simple model instead, the very nearest the detailed one. How many is a
fixed budget, so the cost of a frame does not grow with the number of files.

**The layout does not change.** A model fills the box that the treemap gives its file. So picking, labels and marks work as before, and
only `scene/` learns about Berlin. Which building a file gets is decided in `layout/`, without Three.js, so it can be tested.

**The order**: files first, because their number is the biggest risk; then the quarters one by one; then movement.

## Alternatives considered

- **Free or bought models**: more detail for less work, but a mix of styles, a license to check for each, and downloads.
  Files need a building in five sizes that stay one family, which no kit offers.
- **Models from Blender**: better tools for organic shapes. But houses are boxes with rules, and a script inside the app needs no
  export step and can be read next to the shader.
- **Every building detailed, sorted out by the graphics card**: needs WebGPU to cull on the card, which ADR 0008 put off.
- **Pictures of buildings for the distance (impostors)**: look better than boxes from the side, but this city is mostly seen from
  above and while turning, where the pictures would visibly switch.

## Consequences

- From far away the city is boxes with roofs and windows; the Berlin of the sample appears as you come closer.
- A new kind of building is a function that builds geometry, in two levels.
- A lens still recolors everything, so its colors have to win over the materials.
- A quarter with a landmark has a layout of its own (`web/src/layout/reichstag.ts`). It gives each thing a place that can be clicked on,
  and names the models that stand there. The scene draws them without knowing what they mean, so their meaning is tested without Three.js.
  Each of these quarters changes its level of detail on its own, so many landmarks don't cost more than the nearest ones.
- Until a quarter has its landmark, it stays plain blocks next to a finished city of files.
- A folder's grid has room for the next power of two, so up to half of it is free. That ground is now a park, with trees nearby. It
  means "room for more files here" and nothing else.
- `web/bench.html` shows a made-up city of any size without a server, for measuring, and with `?view=kinds` every building in every
  size. It is not part of the built app.

## Measured

On 2026-12-23, with an integrated Radeon 780M, 1600 × 857 pixels, made-up cities:

| Files | View | Frames per second | Triangles in models |
| --- | --- | --- | --- |
| 60,000 | in a street | 60 | 1.2 million |
| 300,000 | the whole city | 60 | none |
| 1,000,000 | the whole city | 55 | none |
| 1,000,000 | over a district | 43 | 1.3 million |

60 is the most the browser draws. A real system with 405,000 files and folders ran at 59. The models cost the same in every city, so
the rest at a million files probably comes from the boxes: all of them go to the graphics card, also those outside the picture.
Sorting them into tiles should help, and waits until somebody has such a city.

**Update, later on 2026-12-23:** with streets, parks and woods, a million files fell to between 7 and 42 frames per second. The boxes are now
sorted into tiles of 4,096 neighbors (`web/src/scene/boxes.ts`), and tiles outside the picture are skipped. Same machine, made-up cities:

| Files | View | Frames per second |
| --- | --- | --- |
| 400,000 | start, over a district | 60 |
| 1,000,000 | start | 55 to 60 |
| 1,000,000 | over a district | 60 |
| 1,000,000 | from high above | 60 |

Other programs share this graphics card. While they were busy, the start view with a million files fell to 25 to 38.
