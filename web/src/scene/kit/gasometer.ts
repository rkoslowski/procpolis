import { PLINTH } from '../../layout/landmark';
import { MODELS, YARD } from '../../layout/gasometer';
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
import { ball, ledge, P, stack, storeys, wallsOf, type LandmarkBuild } from './parts';

// The Schöneberg Gasometer: a frame of 24 columns, and in it a tank whose rings slide out of each other like a
// telescope. Around it what else a gasworks has. Which model means what is decided in layout/gasometer.ts, which
// also has their sizes. In meters: x from the middle, the front at z = 0.

const iron = paint(Surface.Metal, '#76858a');
const rail = paint(Surface.Metal, '#59666b');
const brick = paint(Surface.Brick, '#96503a');
const stone = paint(Surface.Stone, '#cfc3a6');
const concrete = paint(Surface.Plaster, '#c9c5ba');
const white = paint(Surface.Paint, '#e9e8e3');
const cream = paint(Surface.Paint, '#dcd6c4');
const dark = paint(Surface.Paint, '#1b1d1f');
const red = paint(Surface.Paint, '#b23327');
/** For what shines in the color of a share: a bright surface would wash it out. */
const lamp = paint(Surface.Paint, '#2a2622');
const glow = paint(Surface.Paint, '#ffd9a0');
const water = paint(Surface.Pane, '#2f4a52');

/** A point on a circle, with the angle 0 in front. */
const around = (z: number, r: number, a: number, y: number): P3 => [
  Math.sin(a) * r,
  y,
  z + Math.cos(a) * r,
];

/** Columns in a circle, tied together by rings, with crosses between them. */
function guides(
  b: Builder,
  z: number,
  radius: number,
  columns: number,
  levels: readonly number[],
  thick: number,
): void {
  const top = levels[levels.length - 1] ?? 0;
  // Thin parts vanish from afar, so there they are thicker.
  const k = b.detailed ? 1 : 1.5;
  const step = (2 * Math.PI) / columns;
  for (let i = 0; i < columns; i++) {
    const a = i * step;
    if (b.detailed) {
      // Each column is a lattice of its own: two bars with a zigzag between them.
      const [inner, outer] = [radius - thick, radius + thick];
      b.strut(around(z, inner, a, 0), around(z, inner, a, top), thick * 0.55, iron);
      b.strut(around(z, outer, a, 0), around(z, outer, a, top), thick * 0.55, iron);
      const rungs = Math.round(top / (thick * 3.2));
      for (let n = 0; n < rungs; n++) {
        const [low, high] = [(top * n) / rungs, (top * (n + 1)) / rungs];
        const [from, to] = n % 2 === 0 ? [inner, outer] : [outer, inner];
        b.strut(around(z, from, a, low), around(z, to, a, high), thick * 0.25, iron);
      }
    } else {
      b.strut(around(z, radius, a, 0), around(z, radius, a, top), thick * 1.6, iron);
    }
    levels.forEach((y, n) => {
      b.strut(around(z, radius, a, y), around(z, radius, a + step, y), thick * 0.7 * k, iron);
      const below = levels[n - 1];
      if (below !== undefined) {
        const thin = thick * 0.3 * k;
        b.strut(around(z, radius, a, below), around(z, radius, a + step, y), thin, rail);
        b.strut(around(z, radius, a + step, below), around(z, radius, a, y), thin, rail);
      }
    });
  }
}

/** A round basin of brick, filled with water that seals the tank. */
function basin(b: Builder, z: number, radius: number, high: number, segments: number): void {
  const coarse = 32;
  b.lathe(
    [0, z],
    [
      [radius, 0],
      [radius, high - 0.5],
    ],
    segments,
    brick,
    0,
    coarse,
  );
  b.lathe(
    [0, z],
    [
      [radius + 0.25, high - 0.5],
      [radius + 0.25, high],
      [radius - 0.8, high],
      [radius - 0.8, high - 0.6],
    ],
    segments,
    stone,
    0,
    coarse,
  );
  b.lathe(
    [0, z],
    [
      [radius - 0.8, high - 0.6],
      [0, high - 0.59],
    ],
    segments,
    water,
    0,
    coarse,
  );
}

function gasFrame(b: Builder): void {
  const z = -33.5;
  basin(b, z, 30.4, 5, 72);
  guides(b, z, 32, 24, [6, 17, 28, 39, 50, 61, 72, 79.4], 0.8);
  // The walk around the top.
  b.lathe(
    [0, z],
    [
      [32.6, 79],
      [32.6, 79.6],
      [31, 79.6],
      [31, 79],
    ],
    72,
    iron,
    0,
    24,
  );
}

/** A ring of the tank: sheets of steel with a seam between them. It is stretched to the height it needs. */
function lift(color: string): (b: Builder) => void {
  return (b) => {
    const m = paint(Surface.Seam, color);
    b.lathe(
      [0, -29],
      [
        [28.9, 0],
        [28.9, 10],
      ],
      96,
      m,
      0,
      36,
    );
    for (let i = 0; b.detailed && i < 48; i++) {
      const a = ((i + 0.5) * Math.PI) / 24;
      b.strut(around(-29, 28.9, a, 0), around(-29, 28.9, a, 10), 0.3, m);
    }
  };
}

function glassLift(b: Builder): void {
  b.lathe(
    [0, -29],
    [
      [28.8, 0],
      [28.8, 10],
      [0, 10],
    ],
    96,
    white,
    0,
    36,
  );
}

/** Where one ring hangs in the next. */
function liftRim(b: Builder): void {
  b.lathe(
    [0, -29.5],
    [
      [28.8, 0],
      [29.4, 0.05],
      [29.4, 0.65],
      [28.4, 0.7],
    ],
    96,
    rail,
    0,
    36,
  );
}

/** The lid: a flat dome with ribs. */
function liftRoof(b: Builder): void {
  const high = (r: number): number => 3.6 * (1 - (r / 28.6) ** 2);
  const steps = b.detailed ? 10 : 5;
  const m = paint(Surface.Seam, '#8f9a98');
  b.lathe(
    [0, -29],
    Array.from({ length: steps + 1 }, (_, i): P2 => {
      const r = 28.6 * (1 - i / steps);
      return [r, high(r)];
    }),
    72,
    m,
    0,
    36,
  );
  for (let i = 0; b.detailed && i < 24; i++) {
    const a = (i * Math.PI) / 12;
    for (let k = 0; k < 5; k++) {
      const [far, near] = [28.4 - k * 5.4, 28.4 - (k + 1) * 5.4];
      b.strut(around(-29, far, a, high(far)), around(-29, near, a, high(near)), 0.28, rail);
    }
  }
}

/** The stairs to the top, with a slot that says how much memory is in use. */
function scale(b: Builder): void {
  const block = { x: [-3.6, 3.6], z: [-4.6, -0.2] } as const;
  b.box(block.x, [0, 78], block.z, brick, P.roofing);
  ledge(b, block, 78, 0.9, 0.3, stone, P.roofing);
  b.box([-1.5, 1.5], [78.9, 79.9], [-3.6, -1.2], P.zinc);
  const f = frame(0, 0, -0.2);
  b.block(f, [-1.6, 1.6], [4.6, 73.4], [0, 0.07], stone);
  b.face(f, -1.2, 1.2, 5, 73, 0.1, dark);
  // A mark for every tenth, longer ones for a quarter, a half and three quarters.
  for (let i = 1; i < 10; i++) {
    b.block(f, [1.6, 2.4], [4.9 + i * 6.8, 5.1 + i * 6.8], [0, 0.12], white);
  }
  for (const y of [22, 39, 56]) {
    b.block(f, [-3.4, 3.4], [y - 0.15, y + 0.15], [0, 0.19], white);
  }
}

const bar =
  ([wide, high]: readonly number[]): ((b: Builder) => void) =>
  (b) => {
    b.box([-(wide ?? 1) / 2, (wide ?? 1) / 2], [0, high ?? 1], [-0.28, -0.05], lamp);
  };

// ---------- swap ----------

/** A tank for gas under pressure. */
function pressureBall(b: Builder): void {
  const at: P3 = [0, 12, -9];
  const radius = 8;
  ball(b, at, radius, cream);
  // The band where its legs hold it, and a walk on top.
  b.lathe(
    [0, at[2]],
    [
      [8.05, 11.4],
      [8.5, 11.5],
      [8.5, 12.1],
      [8.05, 12.2],
    ],
    48,
    iron,
    0,
    18,
  );
  const legs = 10;
  const step = (2 * Math.PI) / legs;
  for (let i = 0; i < legs; i++) {
    const a = (i + 0.5) * step;
    b.strut(around(at[2], 8.3, a, 0), around(at[2], 8.3, a, 11.8), b.detailed ? 0.5 : 0.7, iron);
    b.strut(around(at[2], 8.3, a, 0.5), around(at[2], 8.3, a + step, 10.5), 0.14, rail);
    b.strut(around(at[2], 8.3, a + step, 0.5), around(at[2], 8.3, a, 10.5), 0.14, rail);
  }
  b.lathe(
    [0, at[2]],
    [
      [2, 19.6],
      [2, 20.1],
      [0, 20.1],
    ],
    20,
    iron,
  );
  b.lathe(
    [0, at[2]],
    [
      [0.4, 20],
      [0.4, 20.9],
      [0, 20.9],
    ],
    10,
    red,
  );
}

function ballGauge(b: Builder): void {
  b.box([-1.6, 1.6], [0, 14.8], [-1.1, -0.2], P.steel);
  const f = frame(0, 0, -0.2);
  b.face(f, -0.75, 0.75, 1, 14, 0.06, dark);
  for (const y of [4.25, 7.5, 10.75]) {
    b.block(f, [-1.4, 1.4], [y - 0.08, y + 0.08], [0, 0.18], white);
  }
}

/** A small gas holder with one ring. */
function holder(b: Builder): void {
  basin(b, -13, 10.9, 2.6, 48);
  guides(b, -13, 12, 10, [3, 8, 13, 18.4], 0.5);
}

function holderBell(b: Builder): void {
  const m = paint(Surface.Seam, '#6f8f7c');
  b.lathe(
    [0, -10],
    [
      [9.7, 0],
      [9.7, 10.4],
      [6.5, 11.4],
      [0, 11.9],
    ],
    56,
    m,
    0,
    24,
  );
  b.lathe(
    [0, -10],
    [
      [9.75, 9.8],
      [9.95, 9.9],
      [9.95, 10.4],
      [9.6, 10.5],
    ],
    56,
    rail,
    0,
    24,
  );
}

// ---------- huge pages ----------

/** A slab with a crane over it. Lines show where blocks can lie. */
function yard(b: Builder): void {
  const [mid, half] = [-11, 15.6];
  b.box([-half, half], [0, 0.5], [-21.6, -0.4], concrete);
  const { columns, rows, apart } = YARD;
  for (let i = 0; b.detailed && i < columns * rows; i++) {
    const x = ((i % columns) - (columns - 1) / 2) * apart;
    const z = mid + (Math.floor(i / columns) - (rows - 1) / 2) * apart;
    b.box([x - 4.4, x + 4.4], [0.5, 0.53], [z - 4.4, z + 4.4], paint(Surface.Slabs, '#8f8a7e'));
  }
  const yellow = paint(Surface.Paint, '#d9a92e');
  for (const x of [-half + 0.4, half - 0.4]) {
    for (const z of [-20.8, -1.2]) {
      b.strut([x, 0.4, z], [x, 14.6, z + (z < mid ? 3 : -3)], 0.6, yellow);
    }
    b.box([x - 0.35, x + 0.35], [14.2, 15], [-18.5, -3.5], yellow);
  }
  for (const z of [mid - 1, mid + 1]) {
    b.box([-half, half], [14.8, 15.8], [z - 0.35, z + 0.35], yellow);
  }
  b.box([4, 7], [13.8, 14.8], [mid - 1.6, mid + 1.6], P.iron);
}

function block(b: Builder): void {
  b.box([-4.2, 4.2], [0, 4.1], [-8.5, -0.1], concrete);
  // The knobs that hold the next layer.
  for (const x of [-2, 2]) {
    for (const z of [-6.3, -2.3]) {
      b.box([x - 0.6, x + 0.6], [4.1, 4.2], [z - 0.6, z + 0.6], stone);
    }
  }
}

// ---------- the pumps ----------

function pumpHouse(b: Builder): void {
  const block = { x: [-4.4, 4.4], z: [-10.4, -0.6] } as const;
  const windows = { bay: 2.9, share: 0.55, sill: 1, head: 0.8, depth: 0.25 } as const;
  storeys(
    b,
    { ...block, y: 0, floors: 1, floor: 4.8 },
    { ...windows, fill: 'grid', arch: 'round', frame: P.green },
    brick,
  );
  for (const [f, width] of wallsOf(block, 0)) {
    b.block(f, [0, width], [0, 0.5], [0, 0.12], P.socle);
    b.block(f, [0, width], [4.4, 4.8], [0, 0.15], stone);
  }
  b.sweep(
    [-4.7, 4.7],
    [
      [-0.1, 4.7],
      [-5.5, 7.7],
      [-10.9, 4.7],
    ],
    [P.tile],
    brick,
  );
}

/** A tube along z. Unlike a turned body, it lies. */
function tube(b: Builder, y: number, [z0, r0]: P2, [z1, r1]: P2, m: Paint): void {
  const n = b.detailed ? 16 : 8;
  const at = (k: number, r: number, z: number): P3 => {
    const a = (2 * Math.PI * k) / n;
    return [Math.cos(a) * r, y + Math.sin(a) * r, z];
  };
  const [flat, slope] = [z0 - z1, r1 - r0];
  const length = Math.hypot(flat, slope) || 1;
  const normal = (k: number): P3 => {
    const a = (2 * Math.PI * k) / n;
    return [(Math.cos(a) * flat) / length, (Math.sin(a) * flat) / length, slope / length];
  };
  for (let k = 0; k < n; k++) {
    b.quad(
      [at(k, r0, z0), at(k + 1, r0, z0), at(k + 1, r1, z1), at(k, r1, z1)],
      m,
      undefined,
      undefined,
      [normal(k), normal(k + 1), normal(k + 1), normal(k)],
    );
  }
}

function pipe(b: Builder): void {
  const y = 2.9;
  tube(b, y, [-0.2, 1.1], [-23.9, 1.1], rail);
  tube(b, y, [-0.2, 0], [-0.21, 1.1], rail);
  for (const z of [-1.6, -11.8, -22]) {
    b.box([-1.5, 1.5], [0, 2], [z - 0.4, z + 0.4], concrete);
  }
  for (const z of [-0.6, -22.8]) {
    tube(b, y, [z, 1.5], [z - 0.5, 1.5], P.iron);
    tube(b, y, [z, 1.1], [z - 0.01, 1.5], P.iron);
  }
}

/** Arrows around the pipe that point to the back, where the tank is. */
function flow(b: Builder): void {
  for (let i = 0; i < 3; i++) {
    const z = -1 - i * 7;
    tube(b, 2, [z, 1.18], [z - 2.4, 1.18], lamp);
    tube(b, 2, [z - 2.4, 1.18], [z - 2.41, 1.95], lamp);
    tube(b, 2, [z - 2.41, 1.95], [z - 5.4, 1.12], lamp);
  }
}

/** Where a gasworks burns what it can't keep. */
function flare(b: Builder): void {
  b.box([-2.8, 2.8], [0, 1.2], [-5.8, -0.2], concrete);
  stack(b, 0, -3, 45.8, 1.3, iron, red);
  for (let i = 0; i < 3; i++) {
    const a = (i * 2 * Math.PI) / 3;
    b.strut(around(-3, 2.7, a, 1), around(-3, 0.9, a, 26), 0.3, rail);
  }
}

function flame(b: Builder): void {
  const profile = (r: number, high: number): P2[] => [
    [0.5 * r, 0],
    [r, high * 0.28],
    [0.75 * r, high * 0.55],
    [0, high],
  ];
  b.lathe([0, -3], profile(2.2, 10.8), 14, glow);
  b.lathe([1, -2.4], profile(1.2, 7), 10, glow);
  b.lathe([-1, -3.6], profile(1.3, 8), 10, glow);
}

// ---------- the ground ----------

function gasSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.gasSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], paint(Surface.Slabs, '#a29c90'));
  // Gravel around the tank, and a lawn below the swap.
  b.box(
    [-half + 0.5, half - 0.5],
    [PLINTH, PLINTH + 0.06],
    [-depth + 0.5, -75],
    paint(Surface.Gravel, '#8a857a'),
  );
  b.box([-59, -3], [PLINTH, PLINTH + 0.12], [-45, -3], P.lawn);
  b.box([-59, -3], [PLINTH, PLINTH + 0.16], [-25.2, -22.8], P.path);
  // The pipe between the pumps and the tank.
  const y = PLINTH + 2.5;
  const main = b.detailed ? 14 : 8;
  const at = (k: number, x: number): P3 => {
    const a = (2 * Math.PI * k) / main;
    return [x, y + Math.cos(a) * 1.4, -73.6 + Math.sin(a) * 1.4];
  };
  for (let k = 0; k < main; k++) {
    b.quad([at(k, -58), at(k + 1, -58), at(k + 1, 58), at(k, 58)], rail);
  }
  for (const x of [-58, 58]) {
    b.box([x - 0.3, x + 0.3], [PLINTH, y + 1.7], [-75.3, -71.9], P.iron);
  }
  for (const x of [-20, 20]) {
    b.box([x - 1.2, x + 1.2], [y - 1.2, y + 1.2], [-86, -73.6], rail);
  }
  for (let i = 0; i < 4; i++) {
    tree(b, r, -56, -88 - i * 14, 9 + r() * 2.5, PLINTH);
    tree(b, r, -43.5, -146 - (i % 2) * 7, 8 + r() * 2.5, PLINTH);
  }
  for (let i = 0; i < 3; i++) {
    tree(b, r, 55, -100 - i * 12, 9 + r() * 2, PLINTH);
  }
}

function shed(b: Builder): void {
  b.box([-2.8, 2.8], [0, 3.6], [-5.8, -0.2], brick, P.zinc);
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  gasSite: { build: gasSite },
  gasFrame: { build: gasFrame },
  liftKernel: { build: lift('#4c5f6b') },
  liftDrivers: { build: lift('#8b7a5e') },
  liftPrograms: { build: lift('#b0573a') },
  liftShared: { build: lift('#cf9f45') },
  liftGlass: { build: glassLift, made: 'milk' },
  liftRim: { build: liftRim },
  liftRoof: { build: liftRoof },
  scale: { build: scale },
  scaleBar: { build: bar(MODELS.scaleBar) },
  ball: { build: pressureBall },
  ballGauge: { build: ballGauge },
  ballBar: { build: bar(MODELS.ballBar) },
  holder: { build: holder },
  holderBell: { build: holderBell },
  yard: { build: yard },
  block: { build: block },
  pumpHouse: { build: pumpHouse },
  pipe: { build: pipe },
  flow: { build: flow },
  flare: { build: flare },
  flame: { build: flame },
  gasShed: { build: shed },
};
