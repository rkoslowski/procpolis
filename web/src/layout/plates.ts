import type { Building } from './quarter';
import { split, type Box, type Rect } from './treemap';

// Buildings in a grid, and plates with others on them next to it, as control groups lie in each other. All lengths
// are shares of the side of the city. Pure TypeScript, no DOM and no Three.js.

/** Thickness of a plate. */
export const PLATE = 0.002;
export const GAP = 0.003;
/** Share of its cell a building covers, and the widest it gets. */
const FOOTPRINT = 0.7;
const WIDEST = 0.05;

export const shrink = ({ x, z, width, depth }: Rect, by: number): Rect => ({
  x: x + by,
  z: z + by,
  width: Math.max(0, width - 2 * by),
  depth: Math.max(0, depth - 2 * by),
});

/**
 * How many buildings a section has room for: up to a quarter more than it has, so that one building
 * more rarely moves the others. The treemap rounds up to powers of two, but that leaves up to half
 * of the ground empty, which shows when a section stands alone.
 */
export function roomFor(count: number): number {
  const step = 2 ** Math.max(0, Math.floor(Math.log2(count)) - 2);
  return Math.ceil(count / step) * step;
}

/** How much ground a building needs compared with others. Plates need that of what is on them. */
function groundFor(buildings: readonly Building[]): number {
  const plates = buildings.filter(({ inside }) => inside !== undefined);
  const others = buildings.length - plates.length;
  return (
    (others === 0 ? 0 : roomFor(others)) +
    plates.reduce((sum, { inside }) => sum + 1 + groundFor(inside ?? []), 0)
  );
}

/** Where a building stands and how high it is. A plate is as high as PLATE. */
export type PlaceBuilding = (building: Building, box: Box) => void;

/** Places buildings in a grid, and plates with others on them next to it. `tallest` is a height of 1. */
export function placeBuildings(
  buildings: readonly Building[],
  rect: Rect,
  base: number,
  tallest: number,
  place: PlaceBuilding,
): void {
  if (buildings.length === 0) {
    return; // or split() would never end
  }
  const plates = buildings.filter(({ inside }) => inside !== undefined);
  const others = buildings.filter(({ inside }) => inside === undefined);
  const blocks = [...(others.length > 0 ? [others] : []), ...plates.map((plate) => [plate])];
  split(blocks.map(groundFor), 0, blocks.length, rect, (index, part) => {
    const block = blocks[index] ?? [];
    const inside = block[0]?.inside;
    if (inside === undefined || block[0] === undefined) {
      placeGrid(block, part, base, tallest, place);
      return;
    }
    const ground = shrink(part, Math.min(GAP / 2, 0.04 * Math.min(part.width, part.depth)));
    place(block[0], { ...ground, base, height: PLATE });
    placeBuildings(inside, ground, base + PLATE, tallest, place);
  });
}

function placeGrid(
  buildings: readonly Building[],
  rect: Rect,
  base: number,
  tallest: number,
  place: PlaceBuilding,
): void {
  const capacity = roomFor(buildings.length);
  // An even number of columns keeps pairs in one row, such as two processors that share a core.
  const columns =
    capacity === 1
      ? 1
      : Math.min(capacity, 2 * Math.ceil(Math.sqrt((capacity * rect.width) / rect.depth) / 2));
  const cellWidth = rect.width / columns;
  const cellDepth = rect.depth / Math.ceil(capacity / columns);
  const side = Math.min(WIDEST, FOOTPRINT * Math.min(cellWidth, cellDepth));
  buildings.forEach((building, i) => {
    place(building, {
      x: rect.x + ((i % columns) + 0.5) * cellWidth - side / 2,
      z: rect.z + (Math.floor(i / columns) + 0.5) * cellDepth - side / 2,
      width: side,
      depth: side,
      base,
      height: building.height * tallest,
    });
  });
}
