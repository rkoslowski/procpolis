import { PLINTH } from '../../layout/landmark';
import { CIRCLE, MODELS, STALLS, WEDGE } from '../../layout/roundhouse';
import {
  frame,
  paint,
  Surface,
  type Builder,
  type P2,
  type P3,
  type Paint,
  type Random,
} from './builder';
import { tree } from './park';
import { disk, onCircle, P, tube, type LandmarkBuild } from './parts';

// A roundhouse for locomotives: ten stalls of brick around a turntable. Which model means what is decided in
// layout/roundhouse.ts, which also has their sizes. In meters: x from the middle, the front at z = 0.

const brick = paint(Surface.Brick, '#96543a');
const pale = paint(Surface.Brick, '#b98a5e');
const gravel = paint(Surface.Gravel, '#8d877b');
const concrete = paint(Surface.Plaster, '#c4bfb2');
const rail = paint(Surface.Metal, '#6b6f72');
const sleeper = paint(Surface.Wood, '#5b4a3a');
const dark = paint(Surface.Paint, '#1a1b1d');
const glass = paint(Surface.Pane, '#54656f');
const steel = paint(Surface.Metal, '#4d5c5a');
const yellow = paint(Surface.Paint, '#d9a92e');
const black = paint(Surface.Metal, '#24272a');
const boiler = paint(Surface.Metal, '#30353a');
const red = paint(Surface.Paint, '#b8281e');
const cream = paint(Surface.Paint, '#e9e4d2');

const GAUGE = 1.5;

/** Two rails on sleepers, from one point to another. */
function track(b: Builder, [x0, z0]: P2, [x1, z1]: P2, y: number): void {
  const long = Math.hypot(x1 - x0, z1 - z0);
  const [dx, dz] = [(x1 - x0) / long, (z1 - z0) / long];
  const at = (u: number, aside: number, up: number): P3 => [
    x0 + dx * u - dz * aside,
    y + up,
    z0 + dz * u + dx * aside,
  ];
  for (const s of [-1, 1]) {
    b.strut(at(0, s * GAUGE, 0.32), at(long, s * GAUGE, 0.32), b.detailed ? 0.26 : 0.4, rail);
  }
  for (let u = 0.8; b.detailed && u < long; u += 1.7) {
    b.strut(at(u, -2.3, 0.12), at(u, 2.3, 0.12), 0.34, sleeper);
  }
}

// The middle of the circle in the model of the yard.
const YARD_Z =
  -MODELS.roundhouseYard[2] / 2 - (MODELS.roundhouseYard[2] - MODELS.roundhouseYard[0]) / 2;

function roundhouseYard(b: Builder): void {
  const at: P2 = [0, YARD_Z];
  disk(b, at, [CIRCLE.table + 0.8, CIRCLE.gate + 2], 0.1, gravel, 32);
  // The pit of the turntable: a dark round floor with a rail in it, inside a rim of concrete.
  disk(b, at, [0, CIRCLE.table], 0.08, paint(Surface.Slabs, '#5c5850'), 32);
  b.lathe(
    at,
    [
      [CIRCLE.table + 1, 0.1],
      [CIRCLE.table + 1, 0.5],
      [CIRCLE.table + 0.2, 0.5],
      [CIRCLE.table + 0.2, 0.08],
    ],
    64,
    concrete,
    0,
    32,
  );
  disk(b, at, [CIRCLE.table - 1.6, CIRCLE.table - 1.2], 0.2, rail, 32);
  const point = (r: number, a: number): P2 => {
    const [x, , z] = onCircle(YARD_Z, r, a, 0);
    return [x, z];
  };
  for (let k = 0; k < STALLS; k++) {
    const a = -(k + 1.5) * WEDGE;
    track(b, point(CIRCLE.table + 1, a), point(CIRCLE.gate + 2, a), 0.12);
  }
  // The way in, over a strip of gravel.
  b.box([-4, 4], [0, 0.1], [YARD_Z + CIRCLE.table + 0.8, 0], gravel);
  track(b, [0, YARD_Z + CIRCLE.table + 1], [0, 0], 0.12);
  // A signal beside it.
  b.box([-5.2, -4.9], [0, 0.9], [-9.2, -8.9], P.iron);
  if (b.detailed) {
    b.box([-5.15, -4.95], [0, 1], [-9.15, -8.95], cream);
  }
}

/** One stall: a wedge, closed at the back, with its gate open to the turntable. */
function engineStall(b: Builder): void {
  const front = -0.6;
  const back = front - (CIRCLE.back - CIRCLE.gate);
  const slope = Math.tan(WEDGE / 2);
  const half = (z: number): number => (CIRCLE.gate + front - z) * slope;
  /** A strip of roof or wall across the wedge, between two heights. */
  const strip = ([z0, y0]: P2, [z1, y1]: P2, m: Paint): void => {
    b.quad(
      [
        [-half(z0), y0, z0],
        [half(z0), y0, z0],
        [half(z1), y1, z1],
        [-half(z1), y1, z1],
      ],
      m,
    );
  };
  strip([front, 0.12], [back, 0.12], paint(Surface.Slabs, '#6d675d'));
  // The front: a gate between two pillars, and a lintel over it.
  const [gate, high, eaves] = [3.6, 7.6, 9.2];
  const wide = half(front);
  const f = frame(-wide, 0, front);
  const u = (x: number): number => x + wide;
  // Built from three pieces, because the opening has nothing in it.
  b.block(f, [0, u(-gate)], [0, eaves], [-0.7, 0], brick);
  b.block(f, [u(gate), 2 * wide], [0, eaves], [-0.7, 0], brick);
  b.block(f, [u(-gate), u(gate)], [high, eaves], [-0.7, 0], brick);
  for (const s of [-1, 1]) {
    b.block(f, [u(s * wide) - 0.55, u(s * wide) + 0.55], [0, eaves + 0.6], [-0.4, 0.45], pale);
    // The wings of the gate, open to the sides.
    b.box([s * gate - 0.12, s * gate + 0.12], [0.2, high - 1], [front, front + 1.9], P.green);
  }
  b.block(f, [0, 2 * wide], [eaves - 0.5, eaves], [0, 0.3], pale);
  // The back wall, with tall windows.
  const deep = half(back);
  const g = frame(deep, 0, back, Math.PI);
  const bay = (2 * deep) / 4;
  b.wall(
    g,
    [0, 2 * deep],
    [0, 8.4],
    Array.from({ length: 4 }, (_, i) => ({
      u0: (i + 0.24) * bay,
      u1: (i + 0.76) * bay,
      v0: 1.6,
      v1: 7,
      arch: 'segment' as const,
      fill: 'grid' as const,
      columns: 3,
      rows: 5,
    })),
    brick,
  );
  // Seen through the gate and from the side of the way in.
  for (const s of [-1, 1]) {
    const [near, far]: [P3, P3] = [
      [s * half(front), 0, front],
      [s * half(back), 0, back],
    ];
    const up = ([x, , z]: P3, y: number): P3 => [x, y, z];
    b.quad([near, far, up(far, 8.6), up(near, eaves)], brick);
    b.quad([far, near, up(near, eaves), up(far, 8.6)], brick);
    b.quad([up(near, eaves), up(far, 8.6), up(far, 8.6), up([s * half(-7), 0, -7], 12)], brick);
    b.quad([up(far, 8.6), up(near, eaves), up([s * half(-7), 0, -7], 12), up(far, 8.6)], brick);
  }
  // The roof, with a raised row of windows around the whole house.
  strip([front + 0.6, eaves + 0.1], [-5, 11.2], P.roofing);
  strip([-5, 11.2], [-5.01, 13], glass);
  strip([-4.6, 13], [-9.6, 13.6], P.zinc);
  strip([-9.2, 13.6], [-9.21, 11.4], glass);
  strip([-9.2, 11.4], [back - 0.5, 8.5], P.roofing);
  for (let i = 0; b.detailed && i <= 4; i++) {
    const x = -half(-5) + (i * 2 * half(-5)) / 4;
    b.box([x - 0.12, x + 0.12], [11.1, 13], [-5.02, -4.86], steel);
  }
  // The hood that takes the smoke.
  b.box([-0.8, 0.8], [10, 14.8], [-14, -12.4], brick, P.socle);
}

/** The bridge that turns, with a hut for the one who turns it. */
function turntable(b: Builder): void {
  const [long, , deep] = MODELS.turntable;
  const mid = -deep / 2;
  const half = long / 2 - 0.2;
  // It lies along z, so it points at the way in when it stands.
  b.box([-2.6, 2.6], [0.05, 0.42], [mid - half, mid + half], steel, sleeper);
  for (const s of [-1, 1]) {
    b.box([s * 2.5 - 0.2, s * 2.5 + 0.2], [0.05, 1], [mid - half, mid + half], steel);
    b.box(
      [s * GAUGE - 0.12, s * GAUGE + 0.12],
      [0.42, 0.72],
      [mid - half, mid + half],
      paint(Surface.Metal, '#a5abad'),
    );
    for (let i = 0; b.detailed && i <= 8; i++) {
      const z = mid - half + 0.2 + (i * (2 * half - 0.4)) / 8;
      b.box([s * 3.4 - 0.06, s * 3.4 + 0.06], [0.5, 1.9], [z - 0.06, z + 0.06], yellow);
    }
    b.box([s * 3.4 - 0.08, s * 3.4 + 0.08], [1.8, 1.96], [mid - half, mid + half], yellow);
    b.box([s * 3, s * 3.5], [0.4, 0.55], [mid - half, mid + half], sleeper);
  }
  // An arch over the middle, and the hut beside it.
  for (const s of [-1, 1]) {
    b.strut([s * 2.7, 0.6, mid], [s * 2.7, 5.4, mid], 0.4, yellow);
  }
  b.strut([-2.7, 5.4, mid], [2.7, 5.4, mid], 0.4, yellow);
  b.box([3.6, 6.2], [0.4, 3.4], [mid - 1.6, mid + 1.6], P.green, P.zinc);
  b.box([3.55, 6.25], [1.6, 2.8], [mid - 1.2, mid + 1.2], glass);
}

/** A wheel that stands on the rail and looks to one side. */
function wheel(b: Builder, x: number, z: number, r: number, side: number, m: Paint): void {
  const n = b.detailed ? 18 : 10;
  const at = (k: number, radius: number): P3 => {
    const a = (side * 2 * Math.PI * k) / n;
    return [x, r + 0.6 + Math.sin(a) * radius, z - Math.cos(a) * radius];
  };
  const c: P3 = [x, r + 0.6, z];
  for (let k = 0; k < n; k++) {
    b.quad([c, at(k + 1, r), at(k, r), c], m);
  }
}

/** A steam locomotive with its tender, black over red as in Germany. Its nose is at the front. */
function locomotive(b: Builder): void {
  // The frame and the running board.
  b.box([-1.5, 1.5], [1.1, 2], [-15.6, -0.6], red);
  b.box([-2.1, 2.1], [2.4, 2.6], [-13.4, -1.4], black);
  b.box([-2, 2], [1.1, 1.9], [-0.7, -0.3], red);
  for (const s of [-1, 1]) {
    // Buffers, cylinders, and the wheels with their rod.
    tube(b, 1.6, [-0.05, 0.36], [-0.5, 0.36], black);
    b.box([s * 1.95 - 0.5, s * 1.95 + 0.5], [0.9, 2.1], [-3.9, -1.9], black);
    for (let i = 0; i < 4; i++) {
      wheel(b, s * 1.75, -5.4 - i * 2.35, 1.05, s, red);
    }
    wheel(b, s * 1.7, -2.9, 0.6, s, red);
    b.box([s * 1.86 - 0.07, s * 1.86 + 0.07], [1.3, 1.55], [-12.6, -3.6], cream);
    // The tall plates beside the chimney that lead the smoke away.
    b.box([s * 1.95 - 0.05, s * 1.95 + 0.05], [2.8, 5.2], [-3.6, -1.2], black);
  }
  // The boiler, and what stands on it.
  tube(b, 4, [-1, 1.35], [-11.8, 1.45], boiler);
  tube(b, 4, [-0.8, 0], [-1, 1.35], black);
  tube(b, 4, [-0.72, 0], [-0.75, 0.5], red);
  for (const z of [-4.4, -7.6, -10.8]) {
    tube(b, 4, [z, 1.5], [z - 0.24, 1.5], paint(Surface.Metal, '#8d8f8a'));
  }
  for (const [z, r, y] of [
    [-2.3, 0.45, 6.5],
    [-5.6, 0.62, 5.9],
    [-8.6, 0.62, 5.9],
  ] as const) {
    b.lathe(
      [0, z],
      [
        [r, 5],
        [r, y],
        [r * 1.25, y + 0.05],
        [r * 1.1, y + 0.4],
        [0, y + 0.42],
      ],
      14,
      black,
      0,
      8,
    );
  }
  // Lamps.
  for (const [x, y] of [
    [-1.5, 2.5],
    [1.5, 2.5],
    [0, 5.6],
  ] as const) {
    b.box([x - 0.26, x + 0.26], [y, y + 0.5], [-0.95, -0.5], cream);
  }
  // The cab.
  b.box([-2.1, 2.1], [2, 5.9], [-15.4, -11.8], black);
  b.box([-2.3, 2.3], [5.9, 6.2], [-15.8, -11.5], black);
  for (const s of [-1, 1]) {
    b.box([s * 2.12 - 0.03, s * 2.12 + 0.03], [4, 5.3], [-14.6, -12.8], glass);
  }
  // The tender, with its coal.
  b.box([-1.6, 1.6], [1.1, 1.9], [-24.6, -16.2], red);
  b.box([-2.1, 2.1], [1.9, 4.6], [-24.7, -16], black, paint(Surface.Gravel, '#1d1b1a'));
  for (const z of [-17.6, -19.6, -21.6, -23.4]) {
    for (const s of [-1, 1]) {
      wheel(b, s * 1.75, z, 0.6, s, red);
    }
  }
}

function railWaterTower(b: Builder): void {
  const at: P2 = [0, -7.5];
  const turn = (profile: readonly P2[], m: Paint, segments = 24): void => {
    b.lathe(at, profile, segments, m, 0, 10);
  };
  turn(
    [
      [5.2, 0],
      [4.7, 2],
      [4.3, 22],
    ],
    brick,
  );
  turn(
    [
      [4.4, 7],
      [4.8, 7.3],
      [4.8, 8],
      [4.4, 8.3],
    ],
    P.trim,
  );
  turn(
    [
      [4.3, 21],
      [6.6, 24],
      [6.6, 32],
      [7, 32.4],
    ],
    pale,
  );
  turn(
    [
      [7.1, 32.4],
      [4, 35.6],
      [0.4, 37.2],
      [0, 38],
    ],
    P.tileDark,
  );
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const f = frame(at[0] + Math.sin(a) * 6.62, 25.4, at[1] + Math.cos(a) * 6.62, a);
    b.face(f, -0.9, 0.9, 0, 4, 0.03, dark);
    const low = frame(at[0] + Math.sin(a) * 4.45, 12, at[1] + Math.cos(a) * 4.45, a);
    b.face(low, -0.5, 0.5, 0, 3, 0.05, dark);
  }
}

function diskSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.diskSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], paint(Surface.Slabs, '#9b958a'), P.lawn);
  b.box([-half, half], [PLINTH, PLINTH + 0.05], [-2, 0], P.path);
  for (const [x, z] of [
    [-51, -106],
    [51, -106],
    [44, -109],
    [51, -8],
    [42, -5],
    [52, -18],
  ] as const) {
    tree(b, r, x, z, 7 + r() * 3, PLINTH);
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  diskSite: { build: diskSite },
  roundhouseYard: { build: roundhouseYard },
  engineStall: { build: engineStall },
  turntable: { build: turntable },
  locomotive: { build: locomotive },
  railWaterTower: { build: railWaterTower },
};
