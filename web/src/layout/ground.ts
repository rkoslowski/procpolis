import type { CityLayout } from './districts';
import { CELL, Use, type Half } from './plots';
import { NOWHERE } from './path';

// What the ground of the files looks like, plot by plot: a map with one number for each, from which scene/ground.ts
// paints paving, lawns and streets. And what stands on the ground without being a file: trees, lamps and ponds.
// Free of DOM and Three.js.

/** The bits of a number in the map. scene/ground.ts reads them. */
export const BITS = {
  /** A value of `Use`. */
  use: { at: 0, count: 3 },
  /** How deep the folder lies on whose ground the plot is. */
  level: { at: 3, count: 5 },
  /** The same for the smallest folder that also contains the neighbor there. */
  right: { at: 8, count: 5 },
  front: { at: 13, count: 5 },
  rightFront: { at: 18, count: 5 },
  leftFront: { at: 23, count: 5 },
  /** Folders differ a little in their shade. */
  shade: { at: 28, count: 3 },
  /** Whether a path leads through the park here. */
  path: { at: 31, count: 1 },
} as const;
/** Deeper folders look like those at this level. */
const DEEPEST = 2 ** BITS.level.count - 1;

/** Paths in a park are this many plots apart. */
const PATH_STEP = 4;
/** Some crossings of paths have a pond, if the park goes on for this many plots in every direction. */
const POND_ROOM = 2;
const POND_SHARE = 0.4;
/** Groups of trees in parks, and rows of trees along streets, to choose from. */
export const TREE_GROUPS = 5;
export const AVENUES = 2;

/** A number from 0 to 1 that depends on nothing but the plot. */
function chance(column: number, line: number): number {
  return Math.abs(Math.sin(column * 12.9898 + line * 78.233) * 43758.5453) % 1;
}

/** How wide the map of a half is, in plots. Its depth is the side of a square. */
export const mapWidth = ({ path, used }: Half): number =>
  path.side * Math.max(1, Math.ceil(used / path.side ** 2));

/** Whether this and all plots up to `reach` away belong to the park of one folder. */
function isParkAround(half: Half, column: number, line: number, reach: number): boolean {
  const folder = half.folder[half.stepAt(column, line)];
  for (let x = -reach; x <= reach; x++) {
    for (let z = -reach; z <= reach; z++) {
      const step = half.stepAt(column + x, line + z);
      if (step === NOWHERE || half.use[step] !== Use.Park || half.folder[step] !== folder) {
        return false;
      }
    }
  }
  return true;
}

const isOnPath = (half: Half, column: number, line: number): boolean =>
  (column % PATH_STEP === 0 || line % PATH_STEP === 0) && isParkAround(half, column, line, 1);

/** The number of a plot in the map. */
export function describePlot(layout: CityLayout, half: Half, step: number): number {
  const { use, folder, path } = half;
  const column = path.columnOf(step);
  const line = path.lineOf(step);
  const own = folder[step] ?? 0;
  const together = (x: number, z: number): number => {
    const next = half.stepAt(column + x, line + z);
    const other = next === NOWHERE ? 0 : (folder[next] ?? 0);
    const level = layout.level[other === own ? own : layout.common(own, other)] ?? 0;
    return Math.min(DEEPEST, level);
  };
  return (
    ((use[step] ?? Use.Nothing) |
      (Math.min(DEEPEST, layout.level[own] ?? 0) << BITS.level.at) |
      (together(1, 0) << BITS.right.at) |
      (together(0, 1) << BITS.front.at) |
      (together(1, 1) << BITS.rightFront.at) |
      (together(-1, 1) << BITS.leftFront.at) |
      ((Math.imul(own, 0x9e3779b1) >>> 29) << BITS.shade.at) |
      ((use[step] === Use.Park && isOnPath(half, column, line) ? 1 : 0) << BITS.path.at)) >>>
    0
  );
}

/**
 * Writes the plots between two steps into a map, line by line, `width` plots wide. Plots next to them can look
 * different now too. Returns the lines that were written to.
 */
export function drawMap(
  layout: CityLayout,
  half: Half,
  from: number,
  to: number,
  map: Uint32Array,
  width: number,
): ReadonlySet<number> {
  const { path } = half;
  const lines = new Set<number>();
  for (let step = from; step < to; step++) {
    const column = path.columnOf(step);
    const line = path.lineOf(step);
    for (let x = column - 1; x <= column + 1; x++) {
      for (let z = line - 1; z <= line + 1; z++) {
        const next = path.stepAt(x, z);
        const isOther = next < from || next >= to;
        if (next === step || (isOther && next !== NOWHERE && x < width)) {
          map[z * width + x] = next < half.used ? describePlot(layout, half, next) : 0;
          lines.add(z);
        }
      }
    }
  }
  return lines;
}

const hasPond = (half: Half, column: number, line: number): boolean =>
  chance(column, line) < POND_SHARE && isParkAround(half, column, line, POND_ROOM);

/** Whether a pond reaches into a plot. */
function isInPond(half: Half, column: number, line: number): boolean {
  const crossing = (at: number): number => Math.round(at / PATH_STEP) * PATH_STEP;
  const [x, z] = [crossing(column), crossing(line)];
  return Math.max(Math.abs(x - column), Math.abs(z - line)) < POND_ROOM && hasPond(half, x, z);
}

/** What grows on a plot. */
export interface Trees {
  /** Along a street, or on a lawn. */
  readonly isAvenue: boolean;
  /** Which of the groups. */
  readonly group: number;
}

const AVENUE: readonly Trees[] = Array.from({ length: AVENUES }, (_, group) => ({
  isAvenue: true,
  group,
}));
const LAWN: readonly Trees[] = Array.from({ length: TREE_GROUPS }, (_, group) => ({
  isAvenue: false,
  group,
}));

/** The trees on a plot, or null. */
export function treesOn(half: Half, step: number): Trees | null {
  const use = half.use[step];
  if (use !== Use.Street && use !== Use.Green && use !== Use.Park) {
    return null;
  }
  const column = half.path.columnOf(step);
  const line = half.path.lineOf(step);
  const luck = chance(column, line);
  if (use === Use.Street) {
    return AVENUE[Math.floor(luck * AVENUES)] ?? null;
  }
  if (use === Use.Park && (isOnPath(half, column, line) || isInPond(half, column, line))) {
    return null;
  }
  return LAWN[Math.floor(luck * TREE_GROUPS)] ?? null;
}

/** Whether a street has a lamp on this plot. They stand on every other one, in the corner without a tree. */
export const hasLamp = (half: Half, step: number): boolean =>
  half.use[step] === Use.Street && (half.path.columnOf(step) + half.path.lineOf(step)) % 2 === 0;

/** The plots in the middle of the ponds. */
export function pondsOn(half: Half): number[] {
  const ponds: number[] = [];
  const { path, use, used } = half;
  for (let line = 0; line < path.side; line += PATH_STEP) {
    for (let column = 0; column < mapWidth(half); column += PATH_STEP) {
      const step = path.stepAt(column, line);
      if (step < used && use[step] === Use.Park && hasPond(half, column, line)) {
        ponds.push(step);
      }
    }
  }
  return ponds;
}

/** Calls `visit` for each plot in use within `reach` of a point, in world units. */
export function plotsAround(
  half: Half,
  x: number,
  z: number,
  reach: number,
  visit: (step: number, x: number, z: number) => void,
): void {
  const lines = [half.lineAt(z - reach), half.lineAt(z + reach)] as const;
  const last = Math.min(half.path.side - 1, Math.max(...lines));
  const right = Math.min(mapWidth(half) - 1, half.columnAt(x + reach));
  for (let line = Math.max(0, Math.min(...lines)); line <= last; line++) {
    for (let column = Math.max(0, half.columnAt(x - reach)); column <= right; column++) {
      const step = half.stepAt(column, line);
      if (step !== NOWHERE) {
        visit(step, half.xOf(column), half.zOf(line));
      }
    }
  }
}

/** The edge of a folder's ground, as lines between plots: x and z of both ends of each. */
export function borderOf(layout: CityLayout, dir: number): number[] {
  const half = layout.halfOf(dir);
  const { path } = half;
  const lines: number[] = [];
  const [from, to] = layout.rangeOf(dir);
  for (let step = from; step < to; step++) {
    if (!layout.isOn(half, step, dir)) {
      continue;
    }
    const column = path.columnOf(step);
    const line = path.lineOf(step);
    const isOut = (x: number, z: number): boolean => !layout.isOn(half, half.stepAt(x, z), dir);
    const [left, right] = [half.xOf(column), half.xOf(column + 1)];
    // The side towards the line before, and the one towards the next.
    const near = half.isNorth ? half.zOf(line) + CELL : half.zOf(line);
    const far = half.isNorth ? near - CELL : near + CELL;
    if (isOut(column - 1, line)) lines.push(left, near, left, far);
    if (isOut(column + 1, line)) lines.push(right, near, right, far);
    if (isOut(column, line - 1)) lines.push(left, near, right, near);
    if (isOut(column, line + 1)) lines.push(left, far, right, far);
  }
  return lines;
}
