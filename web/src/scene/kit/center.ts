import { MODELS, SHORE } from '../../layout/center';
import { PLINTH } from '../../layout/landmark';
import { frame, paint, Surface, type Builder, type Paint, type Random } from './builder';
import { tree } from './park';
import { P, type LandmarkBuild } from './parts';

// What belongs to no landmark: the bridges over the Spree, and a park where a landmark has nothing to show.

export const water = paint(Surface.Metal, '#2d4b57');
const asphalt = paint(Surface.Gravel, '#4a4a4c');
const walk = paint(Surface.Slabs, '#a7a093');
const stone = paint(Surface.Stone, '#a08e75');
const wall = paint(Surface.Stone, '#8a8172');

/** The height of a street, above the foot of the bridge. */
const STREET = PLINTH - 0.2;
const ROAD = 9;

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
  spreeBridge: { build: spreeBridge },
  pocketPark: { build: pocketPark },
};
