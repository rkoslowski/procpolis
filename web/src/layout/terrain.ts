import { CELL, CENTER, spreadPlots, SHORE, SPREAD_X } from './center';
import { METER } from './landmark';
import { BLOCK_SIDE } from './path';
import type { Rect } from './treemap';

// The land on which the city is built (ADR 0037): where the river runs, how far the city reaches, where the landmarks
// stand, and where the Ringbahn goes. The files take what is left. Everything follows from the size of the city, so
// the same files always give the same land. Free of DOM and Three.js.

/** What a plot can be used for. */
export const Soil = {
  /** On the other side of the river. */
  None: 0,
  Land: 1,
  /** Around each landmark. */
  Road: 2,
  /** A landmark stands on it. */
  Site: 3,
  /** The viaduct of the Ringbahn runs over it. */
  Rail: 4,
  Water: 5,
  /** Beyond the edge of the city. */
  Outside: 6,
  /** The path doesn't lead there, so nothing is ever built on it. */
  Green: 7,
} as const;
export type Soil = (typeof Soil)[keyof typeof Soil];

/** Cities are wider than deep by this much, like the screens on which they are shown. */
const WIDE = 1.25;
/** The city reaches at least this far beyond the landmarks. */
const LEAST = 25;
/** The Ringbahn runs at this share of the radius of the city, until the landmarks are as far apart as they get. */
const RING_SHARE = 0.45;
export const MOST_SPREAD = 1.5;
/** Half of the axes of the Ringbahn when the landmarks stand close together, and how much they grow with the spread. */
const RING = { x: [430, 390], z: [235, 335], middle: 20 } as const;
/** Between the water and the middle of the first plots: a promenade and a road that follow the river. */
export const BANK = 16;
/** How far the middle of a plot has to be from the middle of the tracks. */
const TRACKS = 9.5;
/** Bends of the river between the landmarks. */
const BEND = 45;

const smooth = (t: number): number => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};

/** The outline: how much further than usual the city reaches, for each direction. Long waves and short ones. */
const WAVES = [
  [2, 0.1, 0.7],
  [3, 0.1, 2.1],
  [5, 0.09, 4.4],
  [8, 0.06, 1.3],
  [13, 0.045, 5.2],
  [21, 0.03, 0.4],
  [34, 0.02, 3.3],
] as const;
/** Even where the city doesn't reach far, its waves are this high, or its edge would be straight there. */
const ROUGH = 260;
const DIRECTIONS = 4096;
const OUTLINE = Float32Array.from({ length: DIRECTIONS + 1 }, (_, i) => {
  const angle = (i / DIRECTIONS) * 2 * Math.PI;
  return WAVES.reduce((sum, [n, high, from]) => sum + high * Math.sin(n * angle + from), 1);
});
const outlineAt = (x: number, z: number): number =>
  OUTLINE[Math.round((Math.atan2(z, x) / (2 * Math.PI) + 0.5) * DIRECTIONS)] ?? 1;

/** How far apart the landmarks stand in a city with so many plots: 0 side by side, 1 with whole districts between them. */
export function spreadFor(plots: number): number {
  const radius = Math.sqrt(plots / Math.PI) * CELL;
  const [near, more] = RING.x;
  return Math.min(MOST_SPREAD, Math.max(0, (radius * RING_SHARE - near) / more));
}

export interface Point {
  readonly x: number;
  readonly z: number;
}

/** A bridge over the river: its middle, how long it is, and its angle. */
export interface Crossing extends Point {
  readonly length: number;
  readonly turn: number;
}

export class Terrain {
  /** The ground of each landmark. */
  readonly plots: Readonly<Record<string, Rect>>;
  /** The middle of the tracks, a closed line with points about one plot apart. Empty in a small city. */
  readonly ring: readonly Point[];
  private readonly rails = new Set<number>();
  /** Half of the ground of all landmarks together. */
  private readonly core: { readonly x: number; readonly z: number };
  /** The bends between the landmarks: the Shipyard lies where one of them is furthest north, or it wouldn't be straight there. */
  private readonly wave: number;
  private readonly bendsFrom: number;

  /** `north` and `south`: how far the city reaches beyond the landmarks on both sides of the river. */
  constructor(
    readonly spread: number,
    readonly north: number,
    readonly south: number,
    /** What reachFor() found out. It is the same for all lands with this spread. */
    private readonly reaches = new Map<number, Float64Array>(),
  ) {
    const ship = SPREAD_X.Shipyard[0] + spread * SPREAD_X.Shipyard[1];
    this.wave = (1.5 * Math.PI) / ship;
    this.bendsFrom = ship + 150;
    this.plots = spreadPlots(spread, (x) => this.riverAt(x));
    const rects = Object.values(this.plots);
    const furthest = (of: (rect: Rect) => number): number => Math.max(...rects.map(of));
    this.core = {
      x: furthest(({ x, width }) => Math.max(-x, x + width)),
      z: furthest(({ z, depth }) => Math.max(-z, z + depth)),
    };
    this.ring = spread > 0 ? this.ringLine() : [];
    for (const { x, z } of this.ring) {
      const [column, line] = [Math.floor(x / CELL), Math.floor(z / CELL)];
      for (let i = column - 1; i <= column + 1; i++) {
        for (let j = line - 1; j <= line + 1; j++) {
          if (Math.hypot((i + 0.5) * CELL - x, (j + 0.5) * CELL - z) < TRACKS) {
            this.rails.add(keyOf(i, j));
          }
        }
      }
    }
  }

  /** A land with room for about so many plots of files on both sides of the river. */
  static for(spread: number, north: number, south: number): Terrain {
    const land = new Terrain(spread, LEAST, LEAST);
    const reaches = [land.reachFor(true, north), land.reachFor(false, south)] as const;
    return new Terrain(spread, ...reaches, land.reaches);
  }

  /** The same land, but one side has room for another number of plots. */
  withRoom(isNorth: boolean, plots: number): Terrain {
    const reach = this.reachFor(isNorth, plots);
    const [north, south] = isNorth ? [reach, this.south] : [this.north, reach];
    return new Terrain(this.spread, north, south, this.reaches);
  }

  /** Where the middle of the river is. It runs from west to east. */
  riverAt(x: number): number {
    const away = Math.max(0, Math.abs(x) - this.bendsFrom);
    const isOut = smooth(away / 400);
    const between = this.spread * BEND * Math.sin(this.wave * x) * (1 - isOut);
    const side = x < 0 ? 1.7 : 0;
    // The further out, the wider its bends.
    const wide = 0.11 * away * Math.sin(2.4 * Math.log1p(away / 500) + side);
    return between + isOut * (wide + 32 * Math.sin(away / 135 + 2 * side));
  }

  /** Half of its width, across. */
  shoreAt(x: number): number {
    const away = Math.max(0, Math.abs(x) - this.bendsFrom);
    return SHORE * METER + Math.min(16, 0.006 * away);
  }

  /** How much longer its bank is than the way from west to east. */
  slopeAt(x: number): number {
    return (this.riverAt(x + 1) - this.riverAt(x - 1)) / 2;
  }

  /** How far a point is from the middle of the river, about. Negative in the north. */
  fromRiver(x: number, z: number): number {
    return (z - this.riverAt(x)) / Math.hypot(1, this.slopeAt(x));
  }

  /** How far a point is outside of the city, about. Negative inside. */
  fromCity(x: number, z: number): number {
    return this.beyond(x, z, z < this.riverAt(x) ? this.north : this.south);
  }

  private beyond(x: number, z: number, reach: number): number {
    const dx = Math.max(0, Math.abs(x) - this.core.x) / WIDE;
    const dz = Math.max(0, Math.abs(z) - this.core.z);
    const outline = outlineAt(x, z);
    return Math.hypot(dx, dz) - reach * outline - Math.min(ROUGH, reach) * (outline - 1);
  }

  /** The ground of one side: a box around all of its plots, in whole blocks. */
  boundsOf(isNorth: boolean): Rect {
    const reach = isNorth ? this.north : this.south;
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    const include = (x: number, z: number): void => {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      z0 = Math.min(z0, z);
      z1 = Math.max(z1, z);
    };
    const most = Math.hypot(this.core.x, this.core.z) + 2 * WIDE * reach;
    for (let i = 0; i < 720; i++) {
      const [dx, dz] = [Math.cos((i * Math.PI) / 360), Math.sin((i * Math.PI) / 360)];
      let [near, far] = [0, most];
      while (far - near > 1) {
        const middle = (near + far) / 2;
        if (this.beyond(middle * dx, middle * dz, reach) < 0) {
          near = middle;
        } else {
          far = middle;
        }
      }
      if (far * dz < this.riverAt(far * dx) === isNorth) {
        include(far * dx, far * dz);
      }
    }
    const [west, east] = [x0 - 2 * CELL, x1 + 2 * CELL];
    for (let x = west; x <= east; x += CELL) {
      include(x, this.riverAt(x));
    }
    // One more block on each side: the path may need it to get around something.
    const block = BLOCK_SIDE * CELL;
    const left = (Math.floor(x0 / block) - 1) * block;
    const width = (Math.ceil((x1 - left) / block) + 1) * block;
    const top = (Math.floor(z0 / block) - (isNorth ? 1 : 0)) * block;
    const depth = (Math.ceil((z1 - top) / block) + (isNorth ? 0 : 1)) * block;
    return { x: left, z: top, width, depth };
  }

  /** What the plot with this corner is, if it lies on that side of the river. Roads come later, see `isRoad`. */
  soilAt(left: number, top: number, isNorth: boolean): Soil {
    const [x, z] = [left + CELL / 2, top + CELL / 2];
    const river = this.riverAt(x);
    if (z < river !== isNorth) {
      return Soil.None;
    }
    if (Math.abs(x) < this.core.x + CELL && Math.abs(z) < this.core.z + CELL) {
      for (const plot of Object.values(this.plots)) {
        if (
          left < plot.x + plot.width &&
          left + CELL > plot.x &&
          top < plot.z + plot.depth &&
          top + CELL > plot.z
        ) {
          return Soil.Site;
        }
      }
    }
    if (this.isWet(x, z)) {
      return Soil.Water;
    }
    if (this.beyond(x, z, isNorth ? this.north : this.south) >= 0) {
      return Soil.Outside;
    }
    return this.rails.has(keyOf(Math.round(left / CELL), Math.round(top / CELL)))
      ? Soil.Rail
      : Soil.Land;
  }

  /** Whether a plot with this middle would reach into the river. */
  private isWet(x: number, z: number): boolean {
    const shore = this.shoreAt(x) + BANK;
    // The river is never steeper than that, so most plots are quickly done.
    return Math.abs(z - this.riverAt(x)) < 1.6 * shore && Math.abs(this.fromRiver(x, z)) < shore;
  }

  /** Whether a point lies on that side of the river. */
  isOn(isNorth: boolean, x: number, z: number): boolean {
    return z < this.riverAt(x) === isNorth;
  }

  /** How far one side has to reach, so that about `plots` fit onto it. */
  private reachFor(isNorth: boolean, plots: number): number {
    // In large steps, so that lands of about the same size need only one list.
    const guess = 2 ** (Math.ceil(4 * Math.log2(Math.sqrt(plots) * CELL + this.core.x)) / 4);
    const key = isNorth ? guess : -guess;
    const step = CELL * Math.max(1, Math.round(guess / 60 / CELL));
    const reaches = this.reaches.get(key) ?? this.reachesOf(isNorth, guess, step);
    this.reaches.set(key, reaches);
    return Math.max(LEAST, reaches[Math.round((plots * CELL * CELL) / step ** 2)] ?? guess);
  }

  /** For a grid of points on one side: from which reach on they belong to the city, the smallest first. */
  private reachesOf(isNorth: boolean, guess: number, step: number): Float64Array {
    const taken = isNorth ? -1 : 1;
    const plots = Object.values(this.plots);
    const from: number[] = [];
    for (let x = -3 * guess; x <= 3 * guess; x += step) {
      const built = plots.filter((plot) => x > plot.x && x < plot.x + plot.width);
      const dx = Math.max(0, Math.abs(x) - this.core.x) / WIDE;
      const river = this.riverAt(x) + taken * (this.shoreAt(x) + BANK);
      for (let z = river + (taken * step) / 2; Math.abs(z) <= 3 * guess; z += taken * step) {
        if (!built.some((plot) => z > plot.z && z < plot.z + plot.depth)) {
          const away = Math.hypot(dx, Math.max(0, Math.abs(z) - this.core.z));
          const outline = outlineAt(x, z);
          const reach = (away - ROUGH * (outline - 1)) / outline;
          from.push(reach > ROUGH ? reach : away / (2 * outline - 1));
        }
      }
    }
    return Float64Array.from(from).sort();
  }

  private ringLine(): Point[] {
    const [a, b] = [RING.x, RING.z].map(([near, more]) => near + this.spread * more) as [
      number,
      number,
    ];
    const at = (angle: number): Point => {
      // Not quite an ellipse, as in Berlin.
      const r = 1 + 0.025 * Math.sin(3 * angle + 1) + 0.015 * Math.sin(5 * angle);
      return { x: a * r * Math.cos(angle), z: RING.middle + b * r * Math.sin(angle) };
    };
    // Points at equal distances, so that trains run evenly.
    const fine = Array.from({ length: 4001 }, (_, i) => at((i / 4000) * 2 * Math.PI));
    const lengths = [0];
    for (let i = 1; i < fine.length; i++) {
      const [p, q] = [fine[i - 1] ?? at(0), fine[i] ?? at(0)];
      lengths.push((lengths[i - 1] ?? 0) + Math.hypot(q.x - p.x, q.z - p.z));
    }
    const whole = lengths.at(-1) ?? 0;
    const count = Math.round(whole / 8);
    let next = 0;
    return Array.from({ length: count }, (_, i) => {
      while ((lengths[next] ?? whole) < (i * whole) / count) {
        next += 1;
      }
      return fine[next] ?? at(0);
    });
  }

  /** The bridges: between the landmarks, and then every few blocks as far as there are houses on both banks. */
  bridges(): Crossing[] {
    const found: Crossing[] = [];
    const ship = this.plots.Shipyard ?? CENTER;
    const { x, width } = this.boundsOf(this.north < this.south);
    const isFree = (at: number): boolean =>
      (at < ship.x - 15 || at > ship.x + ship.width + 15) &&
      this.ring.every((point) => Math.hypot(point.x - at, point.z - this.riverAt(at)) > 30);
    for (const side of [-1, 1]) {
      let at = side < 0 ? -BRIDGES_APART : 0;
      while (at > x && at < x + width) {
        // Around the next obstacle, if there is one.
        while (!isFree(at)) {
          at += side * 5;
        }
        const river = this.riverAt(at);
        const reach = this.shoreAt(at) + 7;
        const slope = this.slopeAt(at);
        const long = Math.hypot(1, slope);
        const isInCity = [-1, 1].every(
          (s) => this.fromCity(at - (s * reach * slope) / long, river + (s * reach) / long) < 0,
        );
        if (isInCity) {
          found.push({ x: at, z: river, length: 2 * reach, turn: -Math.atan(slope) });
        }
        at += side * BRIDGES_APART * (1 + Math.min(1, Math.abs(at) / 4000));
      }
    }
    return found;
  }
}

/** The way from one bridge to the next. */
const BRIDGES_APART = 170;

/** One number for each plot of the plane. */
const keyOf = (column: number, line: number): number => (column + 32768) * 65536 + line + 32768;
