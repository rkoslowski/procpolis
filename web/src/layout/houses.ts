import { Building } from './buildings';
import { METER } from './landmark';
import { CELL, Use, type Half } from './plots';

// Houses that grow together (ADR 0036): files next to each other in the same folder, of the same kind and about the same
// size, are sections of one house, like in the blocks of Berlin. Each keeps its own door. Free of DOM and Three.js;
// scene/kit/section.ts builds them.

/** From which size on a file has how many floors. Smaller ones are huts, … */
const FLOORS = [
  [2 * 1024, 3],
  [8 * 1024, 5],
  [48 * 1024, 7],
  [1024 * 1024, 10],
] as const;
/** … and larger ones towers, which stand alone. */
const TOWER = 10 * 1024 * 1024;
/** Files in one house at most. */
export const MOST = 12;

/** In meters: the ground floor, each one above it, and the roof with what stands on it. */
export const STOREY = { ground: 4.2, upper: 3.6, roof: 2.6, top: 1.6 } as const;
/** In meters from the edge of the plot: the free ground in front of a house. */
export const FRONT = 2.5;
export const eavesOf = (floors: number): number => STOREY.ground + (floors - 1) * STOREY.upper;

/** How many floors a file has as part of a house, or 0 if it always stands alone. */
export function floorsOf(building: number, size: number): number {
  if ((building !== Building.Text && building !== Building.Source) || size >= TOWER) {
    return 0;
  }
  return FLOORS.findLast(([from]) => size >= from)?.[1] ?? 0;
}

/** The neighbors in the order of their bits: N, E, S, W, NE, SE, SW, NW. North is -z. */
export const NEIGHBORS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [1, -1],
  [1, 1],
  [-1, 1],
  [-1, -1],
] as const;

/**
 * What a section has to know: a bit for each neighbor that belongs to the same house, then for N, E, S and W whether
 * there is a bare lot, then one that says that it is a section. 0 is a file that stands alone.
 */
const BARE_AT = 8;
const SECTION = 1 << 12;
export const joinedOf = (section: number): number => section & 255;
export const bareOf = (section: number): number => (section >> BARE_AT) & 15;

/** With its house all around it, a file stands in the yard: a small house with two floors, in meters. */
const EVERY_SIDE = 255;
export const isYard = (section: number): boolean => joinedOf(section) === EVERY_SIDE;
export const YARD = { edge: 5.5, width: 9, height: STOREY.ground + STOREY.upper } as const;

/** How high a section is, in meters. */
export const sectionHeight = (floors: number, section: number): number =>
  isYard(section) ? YARD.height : eavesOf(floors) + STOREY.roof + STOREY.top;

/** Seen from above, a quarter turn clockwise: north becomes east. */
const turned = (four: number): number => ((four << 1) | (four >> 3)) & 15;

/**
 * Many sections are the same, only turned. Returns the one with the smallest number, and how many quarter turns
 * clockwise lead from it to this one. So 15 models without bare walls are enough for all 47 neighborhoods.
 */
export function shapeOf(section: number): { readonly shape: number; readonly turns: number } {
  let four = [section & 15, (section >> 4) & 15, bareOf(section)] as const;
  let shape = section & (SECTION - 1);
  let turns = 0;
  for (let i = 1; i < 4; i++) {
    four = [turned(four[0]), turned(four[1]), turned(four[2])];
    const other = four[0] | (four[1] << 4) | (four[2] << BARE_AT);
    if (other < shape) {
      shape = other;
      turns = 4 - i;
    }
  }
  return { shape, turns };
}

/** Where a section stands on its plot, in world units: its walls reach the edge where its neighbors are. */
export function footprintOf(section: number): {
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
} {
  if (isYard(section)) {
    const [edge, width] = [YARD.edge * METER, YARD.width * METER];
    return { x: edge, z: edge, width, depth: width };
  }
  const [north, east, south, west] = [0, 1, 2, 3].map((bit) =>
    (section & (1 << bit)) === 0 ? FRONT * METER : 0,
  ) as [number, number, number, number];
  return { x: west, z: north, width: CELL - west - east, depth: CELL - north - south };
}

/** Houses don't reach beyond a square of 8 x 8 plots, a piece of the path. So a change concerns no more than these. */
const BLOCK_BITS = 6;
export const BLOCK = 1 << BLOCK_BITS;
export const blockOf = (step: number): number => step >> BLOCK_BITS;

/** For each plot of a block: what a file has to have in common with its neighbor, or 0, and in which house it is. */
const alike = new Uint32Array(BLOCK);
const houses = new Int8Array(BLOCK);
const NO_HOUSE = -1;

/**
 * Finds the houses of a block. Along the path, each file takes neighbors that are like it, until the house is
 * full. Calls `visit` for each file with its section.
 */
export function mergeBlock(
  half: Half,
  block: number,
  floors: Uint8Array,
  buildings: Uint8Array,
  visit: (row: number, step: number, section: number) => void,
): void {
  const { path, file, folder, use, used } = half;
  const from = block << BLOCK_BITS;
  const count = Math.min(BLOCK, used - from);
  for (let i = 0; i < count; i++) {
    const row = file[from + i] ?? 0;
    const high = row === 0 ? 0 : (floors[row] ?? 0);
    alike[i] = high === 0 ? 0 : 1 + high * 16 + (buildings[row] ?? 0);
    houses[i] = NO_HOUSE;
  }
  /** The place in this block next to another one, or -1. */
  const beside = (i: number, bit: number): number => {
    const [x, z] = NEIGHBORS[bit] ?? NEIGHBORS[0];
    const column = path.columnOf(from + i) + x;
    // The lines of the northern half run the other way.
    const line = path.lineOf(from + i) + (half.isNorth ? -z : z);
    const next = path.stepAt(column, line) - from;
    return next >= 0 && next < count ? next : -1;
  };

  for (let first = 0; first < count; first++) {
    if (alike[first] === 0 || houses[first] !== NO_HOUSE) {
      continue;
    }
    houses[first] = first;
    const house = [first];
    for (const i of house) {
      for (let bit = 0; bit < 4 && house.length < MOST; bit++) {
        const next = beside(i, bit);
        if (
          next !== -1 &&
          houses[next] === NO_HOUSE &&
          alike[next] === alike[first] &&
          folder[from + next] === folder[from + first]
        ) {
          houses[next] = first;
          house.push(next);
        }
      }
    }
  }

  for (let i = 0; i < count; i++) {
    const row = file[from + i] ?? 0;
    if (row === 0) {
      continue;
    }
    let section = 0;
    if (alike[i] !== 0) {
      for (let bit = 0; bit < NEIGHBORS.length; bit++) {
        const next = beside(i, bit);
        if (next === -1) {
          continue;
        }
        if (houses[next] === houses[i]) {
          section |= 1 << bit;
        } else if (
          bit < 4 &&
          use[from + next] === Use.Lot &&
          folder[from + next] === folder[from + i]
        ) {
          section |= 1 << (BARE_AT + bit);
        }
      }
      // A corner only matters between two neighbors: without them, there is free ground anyway.
      for (let corner = 0; corner < 4; corner++) {
        const sides = (1 << corner) | (1 << ((corner + 1) % 4));
        if ((section & sides) !== sides) {
          section &= ~(16 << corner);
        }
      }
      section |= section === 0 ? 0 : SECTION;
    }
    visit(row, from + i, section);
  }
}
