import { NORTH_EDGE, SOUTH_EDGE } from './center';
import { METER } from './landmark';
import { NOWHERE, Path } from './path';
import type { Rect } from './treemap';

// The plots of the city: equal squares along a winding path, one path for each half (ADR 0036). Free of DOM and
// Three.js.

/** The side of a plot, in world units: 20 m. */
export const CELL = 10;
/** How high the ground of the files lies. */
export const FLOOR = 0.5;

/** What a plot is used for. */
export const Use = {
  /** Beyond the end of the path. */
  Nothing: 0,
  File: 1,
  /** Room for a file or a folder. */
  Park: 2,
  /** The same, but something stood here: a bare lot between its neighbors. */
  Lot: 3,
  Street: 4,
  /** Next to a street, where nothing is ever built. */
  Green: 5,
} as const;
export type Use = (typeof Use)[keyof typeof Use];

/** The plots of one half of the city, by step of its path. */
export class Half {
  path = new Path(1);
  /** The number of steps in use. */
  used = 0;
  use = new Uint8Array(0);
  /** The folder on whose ground a plot lies. For a street, the one that contains both sides. */
  folder = new Int32Array(0);
  /** The row of the file, or 0. */
  file = new Int32Array(0);
  /** The large folder that a plot was built for, or NONE for streets and the green next to them. */
  district = new Int32Array(0);
  /** Plots between the left edge of the first square and the middle of the city. */
  private left = 0;
  /** The pieces of the path that have changed since the last call of takeDirty(). */
  private dirty: { from: number; to: number }[] = [];

  constructor(readonly isNorth: boolean) {}

  /** Starts over, with squares that are 2 ** bits plots wide and room for about `expected` plots. */
  reset(bits: number, expected: number): void {
    this.path = new Path(bits);
    this.used = 0;
    this.reserve(expected);
  }

  /** Puts the middle of what is used at the middle of the city. */
  center(): void {
    this.left = -Math.round(this.columns / 2);
  }

  /** How many columns and lines are in use, in steps of half a square. */
  get columns(): number {
    const { side } = this.path;
    const rest = this.used % (side * side);
    const whole = Math.floor(this.used / (side * side)) * side;
    return whole + (rest === 0 ? 0 : rest <= (side * side) / 2 ? Math.ceil(side / 2) : side);
  }

  get lines(): number {
    const { side } = this.path;
    return this.used <= (side * side) / 4 ? Math.ceil(side / 2) : side;
  }

  xOf(column: number): number {
    return (this.left + column) * CELL;
  }

  zOf(line: number): number {
    return this.isNorth ? NORTH_EDGE * METER - (line + 1) * CELL : SOUTH_EDGE * METER + line * CELL;
  }

  /** The column and line at a point, which can be beyond the edge. */
  columnAt(x: number): number {
    return Math.floor(x / CELL) - this.left;
  }

  lineAt(z: number): number {
    return this.isNorth
      ? Math.ceil((NORTH_EDGE * METER - z) / CELL) - 1
      : Math.floor((z - SOUTH_EDGE * METER) / CELL);
  }

  /** The step at a plot, or NOWHERE if nothing is there. */
  stepAt(column: number, line: number): number {
    const step = this.path.stepAt(column, line);
    return step < this.used ? step : NOWHERE;
  }

  get ground(): Rect {
    const [width, depth] = [this.columns * CELL, this.lines * CELL];
    const z = this.isNorth ? NORTH_EDGE * METER - depth : SOUTH_EDGE * METER;
    return { x: this.xOf(0), z, width, depth };
  }

  set(step: number, use: Use, folder: number, file: number, district: number): void {
    if (step >= this.use.length) {
      this.reserve(Math.max(1024, step + 1, Math.ceil(step * 1.5)));
    }
    this.use[step] = use;
    this.folder[step] = folder;
    this.file[step] = file;
    this.district[step] = district;
    this.touch(step, step + 1);
  }

  touch(from: number, to: number): void {
    const last = this.dirty.at(-1);
    if (last !== undefined && from >= last.from && from <= last.to) {
      last.to = Math.max(last.to, to);
    } else {
      this.dirty.push({ from, to });
    }
  }

  /** The pieces of the path that have changed since the last call. They can overlap. */
  takeDirty(): readonly { readonly from: number; readonly to: number }[] {
    const { dirty } = this;
    this.dirty = [];
    return dirty.map(({ from, to }) => ({ from, to: Math.min(to, this.use.length) }));
  }

  private reserve(capacity: number): void {
    if (capacity <= this.use.length) {
      return;
    }
    const wide = (old: Int32Array): Int32Array<ArrayBuffer> => {
      const larger = new Int32Array(capacity);
      larger.set(old);
      return larger;
    };
    const use = new Uint8Array(capacity);
    use.set(this.use);
    this.use = use;
    this.folder = wide(this.folder);
    this.file = wide(this.file);
    this.district = wide(this.district);
  }
}
