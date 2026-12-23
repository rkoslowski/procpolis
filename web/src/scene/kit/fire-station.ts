import { MODELS } from '../../layout/fire-station';
import { PLINTH } from '../../layout/landmark';
import { frame, paint, Surface, type Builder, type P2, type Random } from './builder';
import { tree } from './park';
import { LAMP, ledge, P, storeys, type LandmarkBuild } from './parts';

// A fire station of brick, as they were built in Berlin around 1900: a row of red gates and a tower in which the hoses
// dry. Which model means what is decided in layout/fire-station.ts, which also has their sizes. In meters: x from the
// middle, the front at z = 0.

const brick = paint(Surface.Brick, '#8f4531');
const sandstone = paint(Surface.Stone, '#cfc3a6');
const red = paint(Surface.Paint, '#a8241b');
const white = paint(Surface.Paint, '#e9e8e3');
const chrome = paint(Surface.Metal, '#c9ced0');
const dark = paint(Surface.Paint, '#1b1d1f');

/** One gate with a window above it. Its neighbors go on without a gap, so it has no walls at the sides. */
function fireBay(b: Builder): void {
  const [wide, , deep] = MODELS.fireBay;
  const half = wide / 2;
  const [front, back] = [frame(-half, 0, -0.3), frame(half, 0, -deep + 0.3, Math.PI)];
  b.wall(
    front,
    [0, wide],
    [0, 7.4],
    [
      {
        u0: 0.65,
        u1: wide - 0.65,
        v0: 0,
        v1: 5,
        arch: 'segment',
        fill: 'plain',
        frame: red,
        depth: 0.45,
      },
    ],
    brick,
  );
  // The gate has four leaves with a window each.
  const leaf = (wide - 1.3) / 4;
  for (let i = 0; i < 4; i++) {
    const u = 0.65 + i * leaf;
    const d = b.detailed ? -0.36 : 0.08;
    b.face(front, u + 0.04, u + leaf - 0.04, 0.05, 4.45, d, red);
    b.face(front, u + 0.16, u + leaf - 0.16, 2.9, 3.9, d + 0.03, dark);
  }
  b.trim(
    front,
    [
      [0.65, 0],
      [0.65, 4.6],
      [wide / 2, 5.05],
      [wide - 0.65, 4.6],
      [wide - 0.65, 0],
    ],
    0.28,
    [0, 0.12],
    sandstone,
  );
  b.block(front, [0, wide], [5.7, 5.95], [0, 0.16], sandstone);
  // The bracket of the lamp.
  b.block(front, [half - 0.75, half + 0.75], [5.85, 6.1], [0, 1.25], P.iron);
  b.wall(
    back,
    [0, wide],
    [0, 7.4],
    [{ u0: 1.2, u1: wide - 1.2, v0: 2, v1: 5, arch: 'segment', fill: 'grid', depth: 0.25 }],
    brick,
  );
  b.sweep(
    [-half, half],
    [
      [0.2, 7.3],
      [0.2, 7.55],
      [-deep / 2, 10.9],
      [-deep - 0.1, 7.55],
      [-deep - 0.1, 7.3],
    ],
    [sandstone, P.tile, P.tile, sandstone],
    brick,
  );
  // The walls at the end of a row. Between two bays nobody sees them.
  for (const s of [-1, 1]) {
    const f = frame(s * (half - 0.01), 0, s < 0 ? -deep + 0.3 : -0.3, (s * Math.PI) / 2);
    b.face(f, 0, deep - 0.6, 0, 7.5, 0, brick);
  }
}

/** The tower where hoses dry, with a clock-like opening for the siren. */
function fireTower(b: Builder): void {
  const block = { x: [-3, 3], z: [-6.5, -0.5] } as const;
  storeys(
    b,
    { ...block, y: 0, floors: 5, floor: 4.2 },
    { bay: 3, share: 0.28, sill: 1.2, head: 0.9, fill: 'box', arch: 'segment', depth: 0.3 },
    brick,
  );
  for (const y of [4.2, 16.8]) {
    ledge(b, block, y - 0.15, 0.35, 0.16, sandstone);
  }
  ledge(b, block, 21, 0.6, 0.35, sandstone);
  b.lathe(
    [0, -3.5],
    [
      [4.7, 21.6],
      [2.6, 23.4],
      [0.5, 26],
      [0.12, 27],
      [0, 27],
    ],
    4,
    P.copper,
    Math.PI / 4,
  );
}

/** The lamp above a gate: a glass dome. */
function fireLamp(b: Builder): void {
  b.lathe(
    [0, -0.85],
    [
      [0.8, 0],
      [0.8, 0.55],
      [0.6, 1],
      [0.25, 1.25],
      [0, 1.3],
    ],
    16,
    LAMP,
    0,
    8,
  );
}

/** Only there so that everybody sees what kind of house this is. */
function fireTruck(b: Builder): void {
  const x: P2 = [-1.4, 1.4];
  b.box(x, [0.7, 3], [-6.6, -0.6], red, white);
  b.box(x, [0.7, 3], [-8.8, -6.75], red, white);
  const cab = frame(0, 0, -8.8, Math.PI);
  b.face(cab, -1.2, 1.2, 1.7, 2.7, 0.03, P.shopFrame);
  for (const s of [-1, 1]) {
    const f = frame(s * 1.4, 0, s < 0 ? -8.8 : -0.6, (s * Math.PI) / 2);
    b.face(f, s < 0 ? 0.3 : 6.4, s < 0 ? 1.7 : 7.8, 1.7, 2.7, 0.03, P.shopFrame);
    b.face(f, s < 0 ? 2.4 : 0.2, s < 0 ? 8 : 5.8, 1.4, 1.75, 0.03, white);
    for (const z of [-1.9, -7.4]) {
      const wheel = frame(s * 1.42, 0, z, (s * Math.PI) / 2);
      const n = b.detailed ? 16 : 8;
      for (let k = 0; k < n; k++) {
        const at = (i: number): readonly [number, number, number] => {
          const a = (2 * Math.PI * i) / n;
          return [wheel.x + s * 0.03, 0.6 + Math.sin(a) * 0.6, z - s * Math.cos(a) * 0.6];
        };
        b.quad([[wheel.x + s * 0.03, 0.6, z], at(k), at(k + 1), at(k + 1)], dark);
      }
    }
  }
  // The ladder lies on the roof.
  for (const u of [-0.45, 0.45]) {
    b.box([u - 0.08, u + 0.08], [3.25, 3.45], [-8.4, -0.4], chrome);
  }
  for (let i = 0; b.detailed && i < 16; i++) {
    b.box([-0.4, 0.4], [3.3, 3.38], [-8.2 + i * 0.5, -8.1 + i * 0.5], chrome);
  }
  b.box([-0.9, 0.9], [3, 3.25], [-8.3, -7.9], paint(Surface.Paint, '#2f63c9'));
}

function fireSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.fireSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], paint(Surface.Slabs, '#a19b90'));
  // The yard where the trucks drive out.
  b.box(
    [-half + 1, half - 1],
    [PLINTH, PLINTH + 0.05],
    [-41, -21],
    paint(Surface.Gravel, '#7d7a74'),
  );
  for (const x of [-33, 33]) {
    tree(b, r, x, -5, 8 + r() * 2, PLINTH);
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  fireSite: { build: fireSite },
  fireBay: { build: fireBay },
  fireTower: { build: fireTower },
  fireLamp: { build: fireLamp },
  fireTruck: { build: fireTruck },
};
