import { MODELS } from '../../layout/carillon';
import { PLINTH } from '../../layout/landmark';
import { frame, paint, Surface, type Builder, type P2, type Random } from './builder';
import { tree } from './park';
import { LAMP, P, type LandmarkBuild } from './parts';

// The Carillon in the Tiergarten: a tower of dark slabs with nothing between them but bells. Which model means what
// is decided in layout/carillon.ts, which also has their sizes. In meters: x from the middle, the front at z = 0.

const granite = paint(Surface.Stone, '#3a3a3d');
const polished = paint(Surface.Metal, '#4b4c50');
const bronze = paint(Surface.Metal, '#6d5636');
const concrete = paint(Surface.Plaster, '#b9b5aa');

function carillon(b: Builder): void {
  const [width, top, depth] = MODELS.carillon;
  // Steps, then four pairs of slabs that stand across the corners.
  b.box([-width / 2, width / 2], [0, 0.6], [-depth, 0], concrete);
  b.box([-width / 2 + 1, width / 2 - 1], [0.6, 1.2], [-depth + 1, -1], concrete);
  for (const s of [-1, 1]) {
    const x = (from: number, to: number): P2 => (s < 0 ? [-to, -from] : [from, to]);
    b.box(x(16, 18), [1.2, top], [-7.5, -1.5], granite);
    b.box(x(16, 18), [1.2, top], [-16.5, -10.5], granite);
    b.box(x(11.5, 16), [1.2, 12], [-16.5, -14.7], granite);
    b.box(x(17.9, 18.3), [1.2, top - 6], [-10.5, -7.5], polished);
  }
  // The house of the one who plays, below the bells.
  b.box([-11, 11], [9, 14], [-15, -3], granite);
  b.wall(
    frame(-10, 9.4, -2.96),
    [0, 20],
    [0, 4],
    Array.from({ length: 6 }, (_, i) => ({
      u0: 0.6 + i * 3.25,
      u1: 3.2 + i * 3.25,
      v0: 0.8,
      v1: 3.4,
      fill: 'modern' as const,
    })),
    granite,
  );
  b.box([-18.6, 18.6], [top - 5, top - 2.6], [-17.2, -0.8], granite);
  b.box([-15, 15], [top - 2.6, top], [-14, -4], granite);
}

function bellFrame(b: Builder): void {
  const [width, top, depth] = MODELS.bellFrame;
  const half = width / 2;
  const mid = -depth / 2;
  for (const s of [-1, 0, 1]) {
    const x = s * (half - 0.7);
    if (s !== 0) {
      b.strut([x, 0, -0.5], [x, top - 0.8, mid], 0.8, P.steel);
      b.strut([x, 0, -depth + 0.5], [x, top - 0.8, mid], 0.8, P.steel);
    }
    b.box([x - 0.9, x + 0.9], [0, 0.4], [-depth, 0], concrete);
  }
  b.box([-half, half], [top - 0.9, top - 0.1], [mid - 0.4, mid + 0.4], P.steel);
}

/** The outline of a bell, from its mouth to its crown. */
const BELL: readonly P2[] = [
  [1.9, 0.1],
  [1.75, 0.55],
  [1.35, 1.35],
  [1.08, 2.3],
  [0.98, 3],
  [0.7, 3.45],
  [0, 3.6],
];

function bell(b: Builder): void {
  b.lathe([0, -2], BELL, 24, bronze, 0, 10);
  // Its inside, and the clapper.
  b.lathe(
    [0, -2],
    [...BELL].reverse().map(([r, y]): P2 => [r * 0.92, y - 0.02]),
    24,
    P.bronze,
    0,
    10,
  );
  b.box([-0.16, 0.16], [0, 2.6], [-2.16, -1.84], P.iron);
  b.box([-0.45, 0.45], [3.5, 4.4], [-2.45, -1.55], P.iron);
}

/** The same, a hand wider: what shines while it rings. */
function peal(b: Builder): void {
  const shell = BELL.map(([r, y]): P2 => [r * 1.03 + 0.02, y * 1.01]);
  b.lathe([0, -2], shell, 24, LAMP, 0, 10);
}

function bellSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.bellSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], P.lawn);
  const path = (x: P2, z: P2): void => {
    b.box(x, [PLINTH - 0.1, PLINTH + 0.1], z, P.path);
  };
  path([-5, 5], [-108, -0.1]);
  path([-half + 0.1, half - 0.1], [-70, -46]);
  path([-26, 26], [-140, -104]);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      tree(b, r, s * (14 + i * 9), -11 - (i % 2) * 12, 9 + r() * 3, PLINTH);
    }
    for (let i = 0; i < 3; i++) {
      tree(b, r, s * 39, -84 - i * 9, 8.5 + r() * 3, PLINTH);
    }
  }
  for (let i = 0; i < 5; i++) {
    tree(b, r, -39 + i * 14, -157 + (i % 2) * 5, 10 + r() * 2, PLINTH);
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  bellSite: { build: bellSite },
  carillon: { build: carillon },
  bellFrame: { build: bellFrame },
  bellBeam: {
    build: (b) => {
      b.box([-16, 16], [0, 0.8], [-0.8, 0], polished);
    },
  },
  bell: { build: bell },
  peal: { build: peal },
  bellShed: {
    build: (b) => {
      b.box([-2.8, 2.8], [0, 3.8], [-5.8, -0.2], granite, P.roofing);
    },
  },
};
