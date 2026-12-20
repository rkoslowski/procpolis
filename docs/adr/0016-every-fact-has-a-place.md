# 16. Every fact has a place in the city

- Date: 2026-12-16
- Status: Superseded by [ADR 0028](0028-fewer-stronger-rows.md): a row stays only if it teaches and fits. Extended
  [ADR 0008](0008-frontend-and-layout.md); amended by [ADR 0023](0023-plain-until-the-data-is-there.md)

## Context

Files are buildings, and that works because a folder tree already is a plan. Processor load, kernel settings or
the battery have no such plan. The easy way is a panel with numbers, but then the city would be a file
browser with a dashboard next to it. The goal is that everything in the inventory can be seen in the city.

## Decision

- **Quarters beside the files.** Facts stand in quarters of their own along the northern edge, behind the
  files from where the camera starts. A quarter is one part of the machine: the power station (processors),
  the citadel (kernel), the reservoir (memory). [docs/city-map.md](../city-map.md) places the whole inventory.
- **A fact is a building or a part of one.** One building per item (a processor, a module, a sensor), and its
  facts appear in the inspector when it is clicked, like those of a file.
- **Buildings speak one language everywhere**: the height is an amount, the filled part of a tank is a share, and
  the color is a state. Clicking says in words what the color means, so color is never the only sign.
- **Quarters are data.** A quarter is a function from facts to buildings (`web/src/layout/civic.ts`), without
  Three.js. The scene only knows boxes.
- **Nothing is invisible.** A group that no quarter asks for gets a plain building per item in the quarter
  "Unsorted". A new reader in the collector therefore shows up in the city before anyone has written a line of
  TypeScript. A test makes sure of it.
- **The panel is the index of the city**, not a second place for the data: it lists the quarters and their
  buildings, and a click flies there.

## Alternatives considered

- **The citadel in the middle**, with the files around it: the stronger picture, but the treemap fills a square,
  and a hole in it would move with every change. To be looked at again with the visual pass (M6).
- **Quarters as folders of the treemap**: one layout for everything, but then a processor would be as large
  as its share of the files.
- **Effects instead of buildings** (haze for temperature, light for load): beautiful and good at a glance, but
  nobody can click on haze. They come in M6, in addition.

## Consequences

- Two sets of boxes are drawn and picked: the files by rows of the store, the quarters by building.
- The quarters have the size of the city as their unit, so they look the same beside 500 files and 2 million.
- Processes (M3) are inhabitants and need a layout of their own. Cgroups, sockets and interfaces follow the rule above.
