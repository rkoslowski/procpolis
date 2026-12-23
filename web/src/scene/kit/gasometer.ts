import { PLINTH } from '../../layout/landmark';
import { MODELS } from '../../layout/gasometer';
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
import { ball, LAMP, onCircle, P, storeys, tube, wallsOf, type LandmarkBuild } from './parts';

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
const water = paint(Surface.Pane, '#2f4a52');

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
      b.strut(onCircle(z, inner, a, 0), onCircle(z, inner, a, top), thick * 0.55, iron);
      b.strut(onCircle(z, outer, a, 0), onCircle(z, outer, a, top), thick * 0.55, iron);
      const rungs = Math.round(top / (thick * 3.2));
      for (let n = 0; n < rungs; n++) {
        const [low, high] = [(top * n) / rungs, (top * (n + 1)) / rungs];
        const [from, to] = n % 2 === 0 ? [inner, outer] : [outer, inner];
        b.strut(onCircle(z, from, a, low), onCircle(z, to, a, high), thick * 0.25, iron);
      }
    } else {
      b.strut(onCircle(z, radius, a, 0), onCircle(z, radius, a, top), thick * 1.6, iron);
    }
    levels.forEach((y, n) => {
      b.strut(onCircle(z, radius, a, y), onCircle(z, radius, a + step, y), thick * 0.7 * k, iron);
      const below = levels[n - 1];
      if (below !== undefined) {
        const thin = thick * 0.3 * k;
        b.strut(onCircle(z, radius, a, below), onCircle(z, radius, a + step, y), thin, rail);
        b.strut(onCircle(z, radius, a + step, below), onCircle(z, radius, a, y), thin, rail);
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
      b.strut(onCircle(-29, 28.9, a, 0), onCircle(-29, 28.9, a, 10), 0.3, m);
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
      b.strut(onCircle(-29, far, a, high(far)), onCircle(-29, near, a, high(near)), 0.28, rail);
    }
  }
}

const bar =
  ([wide, high]: readonly number[]): ((b: Builder) => void) =>
  (b) => {
    b.box([-(wide ?? 1) / 2, (wide ?? 1) / 2], [0, high ?? 1], [-0.28, -0.05], LAMP);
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
    b.strut(
      onCircle(at[2], 8.3, a, 0),
      onCircle(at[2], 8.3, a, 11.8),
      b.detailed ? 0.5 : 0.7,
      iron,
    );
    b.strut(onCircle(at[2], 8.3, a, 0.5), onCircle(at[2], 8.3, a + step, 10.5), 0.14, rail);
    b.strut(onCircle(at[2], 8.3, a + step, 0.5), onCircle(at[2], 8.3, a, 10.5), 0.14, rail);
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
    tube(b, 2, [z, 1.18], [z - 2.4, 1.18], LAMP);
    tube(b, 2, [z - 2.4, 1.18], [z - 2.41, 1.95], LAMP);
    tube(b, 2, [z - 2.41, 1.95], [z - 5.4, 1.12], LAMP);
  }
}

/** Where a gasworks burns what it can't keep: a short pipe with a wide mouth. */
function flare(b: Builder): void {
  const [, high, deep] = MODELS.flare;
  const z = -deep / 2;
  b.box([-3.2, 3.2], [0, 1.2], [-deep + 0.3, -0.3], concrete);
  b.lathe(
    [0, z],
    [
      [1.1, 1.2],
      [1, high - 4],
      [1.9, high - 1],
      [1.9, high - 0.2],
      [1.4, high - 0.3],
      [0, high - 1.2],
    ],
    20,
    iron,
    0,
    10,
  );
  for (const y of [high - 7, high - 1.6]) {
    b.lathe(
      [0, z],
      [
        [y < high - 5 ? 1.12 : 1.95, y],
        [y < high - 5 ? 1.12 : 1.95, y + 0.9],
      ],
      20,
      red,
      0,
      10,
    );
  }
  for (let i = 0; i < 3; i++) {
    const a = (i * 2 * Math.PI) / 3;
    b.strut(onCircle(z, 2.9, a, 1), onCircle(z, 1, a, high * 0.6), 0.26, rail);
  }
}

/** A flame: tongues that lean into each other, red outside and yellow inside. */
function flame(b: Builder): void {
  const [, high, deep] = MODELS.flame;
  const tongue = (x: number, z: number, r: number, tall: number, lean: number, m: Paint): void => {
    const rows = b.detailed ? 9 : 5;
    const n = b.detailed ? 14 : 8;
    const at = (k: number, i: number): P3 => {
      const t = k / rows;
      // Narrow at the bottom, widest at a quarter, and a tip that bends.
      const wide = r * Math.sin(Math.PI * Math.min(1, 0.16 + 0.84 * t ** 0.62)) ** 0.8;
      const a = (2 * Math.PI * i) / n;
      const bend = lean * t * t + Math.sin(t * 5) * 0.16 * r;
      return [x + bend + Math.cos(a) * wide, t * tall, z - deep / 2 + Math.sin(a) * wide];
    };
    for (let k = 0; k < rows; k++) {
      for (let i = 0; i < n; i++) {
        b.quad([at(k, i + 1), at(k, i), at(k + 1, i), at(k + 1, i + 1)], m);
      }
    }
  };
  tongue(0, -0.5, 1.9, high - 0.2, 0.7, paint(Surface.Paint, '#e8431b'));
  tongue(-1.1, 0.1, 1.15, high * 0.62, -0.7, paint(Surface.Paint, '#f0641f'));
  tongue(1.2, 0.2, 1.1, high * 0.55, 0.8, paint(Surface.Paint, '#f0641f'));
  // In front of the others, or it would be hidden inside them.
  tongue(0, 1.1, 1.05, high * 0.5, 0.3, paint(Surface.Paint, '#ffb52e'));
  tongue(0, 1.7, 0.6, high * 0.3, 0.1, paint(Surface.Paint, '#ffe9a8'));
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
  b.box([-59, 59], [PLINTH, PLINTH + 0.12], [-45, -3], P.lawn);
  b.box([-59, 59], [PLINTH, PLINTH + 0.16], [-25.2, -22.8], P.path);
  b.box([39, 49], [PLINTH, PLINTH + 0.18], [-31, -21], paint(Surface.Gravel, '#8a857a'));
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
  for (let i = 0; i < 3; i++) {
    for (const s of [-1, 1]) {
      tree(b, r, s * 54, -92 - i * 20, 9 + r() * 2.5, PLINTH);
    }
  }
  for (const x of [-54, 31, 56]) {
    tree(b, r, x, -10, 7 + r() * 2, PLINTH);
  }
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
  ball: { build: pressureBall },
  ballGauge: { build: ballGauge },
  ballBar: { build: bar(MODELS.ballBar) },
  holder: { build: holder },
  holderBell: { build: holderBell },
  pumpHouse: { build: pumpHouse },
  pipe: { build: pipe },
  flow: { build: flow },
  flare: { build: flare },
  flame: { build: flame },
};
