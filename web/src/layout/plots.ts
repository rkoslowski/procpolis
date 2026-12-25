import { CELL } from './center';
import { Area, BLOCK_SIDE, NOWHERE, Path, routeThrough } from './path';
import { Soil, type Terrain } from './terrain';
import type { Rect } from './treemap';
import { Pace, type Work } from './work';

// The plots of the city: equal squares along a winding path, one path for each half (ADR 0036). Free of DOM and
// Three.js.

export { CELL };
/** How high the ground of the files lies. */
export const FLOOR = 0.5;

/** So many plots of a block have to be dry, or the city leaves it out. */
const ENOUGH = 24;

/** What a plot is used for. */
export const Use = {
  /** Outside of the city, or water. */
  Nothing: 0,
  File: 1,
  /** Room for a file or a folder. */
  Park: 2,
  /** The same, but something stood here: a bare lot between its neighbors. */
  Lot: 3,
  Street: 4,
  /** Next to a street, where nothing is ever built. */
  Green: 5,
  /** The ground of a landmark. */
  Site: 6,
  /** On the ground of a folder, but below the tracks of the Ringbahn. */
  Rail: 7,
} as const;
export type Use = (typeof Use)[keyof typeof Use];

/** The plots of one half of the city, by step of its path. */
export class Half {
  path = new Path(1, 1, []);
  /** The number of steps in use. */
  used = 0;
  use = new Uint8Array(0);
  /** The folder on whose ground a plot lies. For a street, the one that contains both sides. */
  folder = new Int32Array(0);
  /** The row of the file, or 0. */
  file = new Int32Array(0);
  /** The large folder that a plot was built for, or NONE for streets and the green next to them. */
  district = new Int32Array(0);
  /** What each plot can be used for: a value of `Soil`. */
  soil = new Uint8Array(0);
  /** The path jumps from here on: these plots stay green. */
  private onPath = 0;
  /** How many plots are free for files, parks and streets. */
  land = 0;
  /** A box around all plots. */
  ground: Rect = { x: 0, z: 0, width: 0, depth: 0 };
  /** The pieces of the path that have changed since the last call of takeDirty(). */
  private dirty: { from: number; to: number }[] = [];

  /** Where bare lots became something else since the last call of takeFilled(). */
  private filled: number[] = [];

  constructor(readonly isNorth: boolean) {}

  /** Starts over on another land, with nothing built on it. */
  *reset(terrain: Terrain): Work<void> {
    this.ground = terrain.boundsOf(this.isNorth);
    const { ground } = this;
    const pace = new Pace();
    const [wide, deep] = [ground.width, ground.depth].map((size) => size / CELL / BLOCK_SIDE) as [
      number,
      number,
    ];
    // What the plots are, line by line, and from that what each block is.
    const columns = wide * BLOCK_SIDE;
    const soils = new Uint8Array(columns * deep * BLOCK_SIDE);
    const areas = new Uint8Array(wide * deep);
    for (let place = 0; place < areas.length; place++) {
      if (place % 64 === 0) yield;
      const [left, first] = [(place % wide) * BLOCK_SIDE, Math.floor(place / wide) * BLOCK_SIDE];
      const middle = BLOCK_SIDE / 2;
      const distance = terrain.fromCity(this.xOf(left + middle), this.zOf(first + middle));
      if (distance > 2 * BLOCK_SIDE * CELL) {
        areas[place] = terrain.isOn(this.isNorth, this.xOf(left + middle), this.zOf(first + middle))
          ? Area.Open
          : Area.Closed;
        continue;
      }
      let [city, dry, wet] = [0, 0, 0];
      for (let line = first; line < first + BLOCK_SIDE; line++) {
        for (let column = left; column < left + BLOCK_SIDE; column++) {
          const soil = terrain.soilAt(this.xOf(column), this.zOf(line), this.isNorth);
          soils[line * columns + column] = soil;
          city += soil !== Soil.None && soil !== Soil.Water && soil !== Soil.Outside ? 1 : 0;
          wet += soil === Soil.Water || soil === Soil.None ? 1 : 0;
          dry += soil === Soil.Outside ? 1 : 0;
        }
      }
      areas[place] =
        city + dry < ENOUGH
          ? Area.Closed
          : city < ENOUGH
            ? Area.Open
            : wet > 0
              ? Area.Edge
              : Area.City;
    }
    // The blocks beside those at the bank are left open too, or the path couldn't get around bends of the river.
    const inner = areas.slice();
    areas.forEach((area, place) => {
      const column = place % wide;
      const beside = [
        column > 0 ? place - 1 : place,
        column < wide - 1 ? place + 1 : place,
        place - wide,
        place + wide,
      ];
      if (area === Area.City && beside.some((other) => areas[other] === Area.Edge)) {
        inner[place] = Area.Edge;
      }
    });
    yield;
    const route = routeThrough(wide, deep, inner);
    this.onPath = route.length * BLOCK_SIDE ** 2;
    // What the path doesn't reach comes at its end, and stays green.
    const isOnPath = new Set(route);
    inner.forEach((area, place) => {
      if (area >= Area.Edge && !isOnPath.has(place)) {
        route.push(place);
      }
    });
    yield;
    const path = new Path(wide, deep, route);
    const count = path.steps;
    this.path = path;
    this.used = count;
    this.land = 0;
    this.dirty = [];
    this.filled = [];
    this.soil = new Uint8Array(count);
    this.use = new Uint8Array(count);
    this.folder = new Int32Array(count);
    this.file = new Int32Array(count);
    this.district = new Int32Array(count);
    const { soil, onPath } = this;
    const soilAt = (column: number, line: number): number =>
      column < 0 || line < 0 || column >= columns
        ? Soil.None
        : (soils[line * columns + column] ?? 0);
    for (let step = 0; step < count; step++) {
      if (pace.isDue()) yield;
      const [column, line] = [path.columnOf(step), path.lineOf(step)];
      let here = soilAt(column, line);
      const place = (line >> 3) * wide + (column >> 3);
      if (here === Soil.None || here === Soil.Outside) {
        // A detour at the edge leads through blocks that would lie outside. No meadow stays between it and the city.
        const isDetour = [place, place - 1, place + 1, place - wide, place + wide].some(
          (other) => inner[other] === Area.Open && isOnPath.has(other),
        );
        here = isDetour && here === Soil.Outside ? Soil.Land : Soil.None;
      }
      if (here === Soil.Land || here === Soil.Rail) {
        let isRoad = false;
        for (let i = column - 1; i <= column + 1; i++) {
          for (let j = line - 1; j <= line + 1; j++) {
            isRoad ||= soilAt(i, j) === Soil.Site;
          }
        }
        here = isRoad ? Soil.Road : step >= onPath ? Soil.Green : here;
      }
      soil[step] = here === Soil.Water ? Soil.None : here;
      this.land += here === Soil.Land ? 1 : 0;
    }
  }

  xOf(column: number): number {
    return this.ground.x + column * CELL;
  }

  /** Lines are counted away from the river. */
  zOf(line: number): number {
    const { z, depth } = this.ground;
    return this.isNorth ? z + depth - (line + 1) * CELL : z + line * CELL;
  }

  /** The column and line at a point, which can be beyond the edge. */
  columnAt(x: number): number {
    return Math.floor((x - this.ground.x) / CELL);
  }

  lineAt(z: number): number {
    const { z: top, depth } = this.ground;
    return this.isNorth ? Math.ceil((top + depth - z) / CELL) - 1 : Math.floor((z - top) / CELL);
  }

  /** The step at a plot, or NOWHERE if nothing is there. */
  stepAt(column: number, line: number): number {
    const step = this.path.stepAt(column, line);
    return step < this.used && this.use[step] !== Use.Nothing ? step : NOWHERE;
  }

  set(step: number, use: Use, folder: number, file: number, district: number): void {
    if (this.use[step] === Use.Lot && use !== Use.Lot) {
      this.filled.push(step);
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

  /** The bare lots that are gone since the last call. The houses next to them get windows again. */
  takeFilled(): readonly number[] {
    const { filled } = this;
    this.filled = [];
    return filled;
  }

  /** The pieces of the path that have changed since the last call. They can overlap. */
  takeDirty(): readonly { readonly from: number; readonly to: number }[] {
    const { dirty } = this;
    this.dirty = [];
    return dirty.map(({ from, to }) => ({ from, to: Math.min(to, this.use.length) }));
  }
}
