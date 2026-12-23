import {
  HARBORS,
  MODELS,
  NORTH_EDGE,
  SHORE,
  SOUTH_EDGE,
  STREETS,
  WATER,
} from '../../layout/center';
import { PLINTH } from '../../layout/landmark';
import { frame, paint, Surface, type Builder, type P2, type Paint, type Random } from './builder';
import { tree } from './park';
import { P, type LandmarkBuild } from './parts';

// The ground of the center (ADR 0035): the Spree, its banks, streets and bridges.

export const water = paint(Surface.Metal, '#2d4b57');
const asphalt = paint(Surface.Gravel, '#4a4a4c');
const line = paint(Surface.Paint, '#dedbd2');
const walk = paint(Surface.Slabs, '#a7a093');
const stone = paint(Surface.Stone, '#a08e75');
const wall = paint(Surface.Stone, '#8a8172');

/** Lawns lie a little lower than streets, and those a little lower than plots, or they would flicker. */
const LAWN = PLINTH - 0.5;
const STREET = PLINTH - 0.2;
const ROAD = 9;
const SIDEWALK = 3.5;
const LEVEL = PLINTH - WATER;

type Along = 'x' | 'z';

/** A street with sidewalks and a dashed line, along x or z. `at` is its middle. */
function street(b: Builder, along: Along, at: number, [from, to]: P2): void {
  const lay = ([a0, a1]: P2, [c0, c1]: P2, y: number, m: Paint): void => {
    if (along === 'x') {
      b.box([a0, a1], [y - 0.4, y], [c0, c1], m);
    } else {
      b.box([c0, c1], [y - 0.4, y], [a0, a1], m);
    }
  };
  lay([from, to], [at - ROAD / 2, at + ROAD / 2], STREET, asphalt);
  for (const s of [-1, 1]) {
    const edge = at + s * (ROAD / 2);
    lay([from, to], s < 0 ? [edge - SIDEWALK, edge] : [edge, edge + SIDEWALK], STREET + 0.12, walk);
  }
  if (b.detailed) {
    for (let a = from + 3; a < to - 4; a += 9) {
      lay([a, a + 4], [at - 0.12, at + 0.12], STREET + 0.06, line);
    }
  }
}

/** The river and the lawns on both sides, from one edge of the files to the other. */
function banks(
  b: Builder,
  [x0, x1]: P2,
  harbors: readonly { readonly x: P2; readonly back: number }[],
): void {
  const north = NORTH_EDGE - SOUTH_EDGE;
  const [near, far] = [SHORE - SOUTH_EDGE, -SHORE - SOUTH_EDGE];
  b.box([x0, x1], [0, LEVEL], [far, near], water);
  b.box([x0, x1], [0, LAWN], [near, 0], P.lawn);
  let from = x0;
  const shore = (to: number): void => {
    b.box([from, to], [0, LAWN], [north, far], P.lawn);
    b.box([from, to], [0, PLINTH], [far - 1.2, far], wall, walk);
  };
  for (const { x, back } of harbors) {
    shore(x[0]);
    b.box(x, [0, LAWN], [north, back - SOUTH_EDGE], P.lawn);
    from = x[1];
  }
  shore(x1);
  b.box([x0, x1], [0, PLINTH], [near, near + 1.2], wall, walk);
}

function centerSite(b: Builder): void {
  const [width] = MODELS.centerSite;
  const [west, east] = STREETS.x;
  const middle = (west + east) / 2;
  const half = width / 2;
  const inSite = ([a, c]: P2): P2 => [a - middle, c - middle];
  banks(
    b,
    [-half, half],
    HARBORS.map(({ x, back }) => ({ x: inSite(x), back })),
  );
  const z = (meters: number): number => meters - SOUTH_EDGE;
  const quay = SHORE + STREETS.fromShore;
  street(b, 'x', z(quay), [-half, half]);
  street(b, 'x', z(-quay), inSite(STREETS.northQuay));
  street(b, 'x', z(SOUTH_EDGE - STREETS.fromEdge), [-half, half]);
  street(b, 'x', z(NORTH_EDGE + STREETS.fromEdge), [-half, half]);
  const past = ROAD / 2 + SIDEWALK;
  for (const x of STREETS.north) {
    const ends: P2 = [z(NORTH_EDGE + STREETS.fromEdge + past), z(-quay - past)];
    street(b, 'z', x - middle, ends);
  }
  for (const x of STREETS.south) {
    const ends: P2 = [z(quay + past), z(SOUTH_EDGE - STREETS.fromEdge - past)];
    street(b, 'z', x - middle, ends);
  }
}

/** A bridge of sandstone with three arches. It rises a little toward its middle. */
function spreeBridge(b: Builder): void {
  const [width, , depth] = MODELS.spreeBridge;
  const half = width / 2;
  const n = b.detailed ? 24 : 12;
  const deck = (z: number): number => {
    const t = (2 * z) / depth + 1; // from -1 to 1
    return STREET + 0.1 + 2.6 * (1 - t * t);
  };
  // The openings, along z: middle and half of the width. Each is a flat arch.
  const span = (2 * SHORE) / 3;
  const arches = [-1, 0, 1].map((i) => -depth / 2 + i * span);
  const open = span / 2 - 1.4;
  const under = (z: number): number => {
    const arch = arches.find((middle) => Math.abs(z - middle) < open);
    if (arch === undefined) {
      return 0;
    }
    const t = (z - arch) / open;
    return Math.max(0, (deck(arch) - 1) * Math.sqrt(Math.max(0, 1 - t * t)));
  };
  const steps = n * 3;
  const at = (i: number): number => -depth + (depth * i) / steps;
  for (let i = 0; i < steps; i++) {
    const [z0, z1] = [at(i), at(i + 1)];
    const [low0, low1, y0, y1] = [under(z0), under(z1), deck(z0), deck(z1)];
    for (const s of [-1, 1]) {
      const x = s * half;
      const [p, q] = s > 0 ? [z1, z0] : [z0, z1];
      const [lp, lq, yp, yq] = s > 0 ? [low1, low0, y1, y0] : [low0, low1, y0, y1];
      b.quad(
        [
          [x, lp, p],
          [x, lq, q],
          [x, yq + 1.1, q],
          [x, yp + 1.1, p],
        ],
        stone,
      );
      // The parapet from inside, and its top.
      const inner = s * (half - 0.5);
      b.quad(
        [
          [inner, yq, q],
          [inner, yp, p],
          [inner, yp + 1.1, p],
          [inner, yq + 1.1, q],
        ],
        stone,
      );
      b.quad(
        [
          [x, yp + 1.1, p],
          [x, yq + 1.1, q],
          [inner, yq + 1.1, q],
          [inner, yp + 1.1, p],
        ],
        walk,
      );
    }
    const flat = (x0: number, x1: number, up: number, m: Paint): void => {
      b.quad(
        [
          [x0, y1 + up, z1],
          [x1, y1 + up, z1],
          [x1, y0 + up, z0],
          [x0, y0 + up, z0],
        ],
        m,
      );
    };
    flat(-half + 0.5, -ROAD / 2, 0.12, walk);
    flat(-ROAD / 2, ROAD / 2, 0, asphalt);
    flat(ROAD / 2, half - 0.5, 0.12, walk);
    if (low0 + low1 > 0) {
      b.quad(
        [
          [-half, low0, z0],
          [half, low0, z0],
          [half, low1, z1],
          [-half, low1, z1],
        ],
        wall,
      );
    }
  }
  // Lamps on the pillars.
  for (const z of arches.flatMap((middle) => [middle - span / 2, middle + span / 2])) {
    for (const s of [-1, 1]) {
      const y = deck(z) + 1.1;
      const f = frame(s * (half - 0.25), y, z);
      b.block(f, [-0.09, 0.09], [0, 3.2], [-0.09, 0.09], P.iron);
      b.block(f, [-0.28, 0.28], [3.2, 3.8], [-0.28, 0.28], P.white);
    }
  }
}

/** Lawns with a crossing of paths, trees and benches. */
function pocketPark(b: Builder, r: Random): void {
  const [width] = MODELS.pocketPark;
  const half = width / 2;
  b.box([-half, half], [0, 0.5], [-width, 0], P.lawn);
  b.box([-1.3, 1.3], [0.5, 0.62], [-width, 0], walk);
  b.box([-half, half], [0.5, 0.6], [-half - 1.3, -half + 1.3], walk);
  for (const [x, z, height] of [
    [-13, -9, 12],
    [12, -11, 10],
    [-9, -32, 9],
    [14, -33, 12.4],
    [4, -26, 7],
  ] as const) {
    tree(b, r, x, z, height, 0.5);
  }
  for (const x of [-7, 6]) {
    b.box([x - 1, x + 1], [0.95, 1.05], [-half + 1.6, -half + 2.1], P.shutter);
    b.box([x - 1, x + 1], [1.05, 1.5], [-half + 2.1, -half + 2.2], P.shutter);
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  centerSite: { build: centerSite },
  reach: {
    build: (b) => {
      banks(b, [-MODELS.reach[0] / 2, MODELS.reach[0] / 2], []);
    },
  },
  spreeBridge: { build: spreeBridge },
  pocketPark: { build: pocketPark },
  copse: {
    build: (b, r) => {
      for (const [x, z, height] of [
        [-8, -10, 12.6],
        [6, -14, 11],
        [-3, -24, 9.5],
        [10, -27, 12],
      ] as const) {
        tree(b, r, x, z, height);
      }
    },
  },
  linden: {
    build: (b, r) => {
      tree(b, r, 0, -5, 12.4);
    },
  },
};
