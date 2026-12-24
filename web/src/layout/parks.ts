import type { Rect, Vacant } from './treemap';

// What the free ground of a folder looks like: a lawn with trees, and in the largest ones paths and a pond, like
// the Tiergarten. Everything follows from the free ground itself, so it is the same at every visit. Free of DOM
// and Three.js.

/** Free ground at least this deep and this long gets paths and a pond. */
const PARK_DEPTH = 40;
const PARK_LENGTH = 90;
/** A path is about 3 m wide. */
const PATH = 1.6;
/** How far the pond, its shore and the path around it reach, compared with the pond alone. */
export const SHORE_REACH = 1.12;
export const RING_REACH = 1.24;
/** How many groups of trees there are to choose from. */
export const TREE_GROUPS = 5;

export interface Park {
  /** Without gaps between their cells. */
  readonly lawns: readonly Rect[];
  readonly paths: readonly Rect[];
  /** An oval that fills this rectangle. */
  readonly pond: Rect | null;
}

/** A number from 0 to 1 that depends on nothing but the place. */
const chance = (x: number, z: number): number =>
  Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;

export function parkOn(vacant: Vacant): Park {
  const { x, z, cellWidth, cellDepth, columns, from, to } = vacant;
  const lawns: Rect[] = [];
  const add = (column: number, row: number, wide: number, deep: number): void => {
    if (wide > 0 && deep > 0) {
      lawns.push({
        x: x + (column + 0.05) * cellWidth,
        z: z + (row + 0.05) * cellDepth,
        width: (wide - 0.1) * cellWidth,
        depth: (deep - 0.1) * cellDepth,
      });
    }
  };
  // What is left of the row with the last file, then the empty rows in front of it.
  const used = from % columns;
  const next = Math.ceil(from / columns);
  const rows = to / columns - next;
  if (used > 0) {
    add(used, next - 1, columns - used, rows > 0 ? 1.1 : 1); // no gap between the two
  }
  add(0, next, columns, rows);

  const [width, depth] = [columns * cellWidth, rows * cellDepth];
  if (Math.min(width, depth) < PARK_DEPTH || Math.max(width, depth) < PARK_LENGTH) {
    return { lawns, paths: [], pond: null };
  }
  // Paths run between the cells, where no trees stand.
  const column = Math.round(columns * (0.35 + 0.3 * chance(x, z)));
  const row = next + Math.round(rows / 2);
  const [middleX, middleZ] = [x + column * cellWidth, z + row * cellDepth];
  const long = Math.min(0.4 * width, 1.1 * depth);
  const short = Math.min(0.4 * depth, 1.1 * width);
  const [left, right] = [x + 0.05 * cellWidth, x + (columns - 0.05) * cellWidth];
  const [back, front] = [z + (next + 0.05) * cellDepth, z + (next + rows - 0.05) * cellDepth];
  const alongX = (from: number, to: number): Rect => ({
    x: from,
    z: middleZ - PATH / 2,
    width: to - from,
    depth: PATH,
  });
  const alongZ = (at: number, from: number, to: number): Rect => ({
    x: at - PATH / 2,
    z: from,
    width: PATH,
    depth: to - from,
  });
  // Up to below the shore, which covers their ends.
  const [reachX, reachZ] = [0.4 * long, 0.4 * short];
  const paths = [
    alongX(left, middleX - reachX),
    alongX(middleX + reachX, right),
    alongZ(middleX, back, middleZ - reachZ),
    alongZ(middleX, middleZ + reachZ, front),
  ];
  // More paths across, about as far apart as the park is deep.
  const step = Math.max(4, Math.round(depth / cellWidth));
  for (let at = column % step; at < columns; at += step) {
    const across = x + at * cellWidth;
    if (at > 0 && Math.abs(across - middleX) > (long / 2) * RING_REACH) {
      paths.push(alongZ(across, back, front));
    }
  }
  return {
    lawns,
    paths,
    pond: { x: middleX - long / 2, z: middleZ - short / 2, width: long, depth: short },
  };
}

/** Which group of trees stands on a free cell, or null if there is none. */
export function treesOn(vacant: Vacant, { pond }: Park, cell: number): number | null {
  const x = vacant.x + ((cell % vacant.columns) + 0.5) * vacant.cellWidth;
  const z = vacant.z + (Math.floor(cell / vacant.columns) + 0.5) * vacant.cellDepth;
  if (pond !== null) {
    const u = (x - pond.x - pond.width / 2) / (pond.width / 2 + vacant.cellWidth / 2);
    const v = (z - pond.z - pond.depth / 2) / (pond.depth / 2 + vacant.cellDepth / 2);
    // Meadows of a few cells between the trees.
    const meadow = chance(
      Math.floor((cell % vacant.columns) / 4),
      Math.floor(cell / vacant.columns / 3),
    );
    if (Math.hypot(u, v) < RING_REACH || meadow < 0.25) {
      return null;
    }
  }
  return Math.floor(chance(x, z) * TREE_GROUPS);
}
