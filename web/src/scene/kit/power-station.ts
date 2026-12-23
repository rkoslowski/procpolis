import { PLINTH } from '../../layout/landmark';
import { HALL, MODELS } from '../../layout/power-station';
import { frame, paint, Surface, type Builder, type P2, type P3 } from './builder';
import {
  ball,
  disk,
  flatBlades,
  LAMP,
  ledge,
  P,
  ring,
  slab,
  storeys,
  wallsOf,
  type Grid,
  type LandmarkBuild,
} from './parts';

// The power station with its cooling towers, and what lies in front of it: a substation, a battery and a field of solar
// panels. Which model means what is decided in layout/power-station.ts, which also has their sizes.
// In meters: x from the middle, the front at z = 0.

const concrete = paint(Surface.Plaster, '#cbc7bc');
const rim = paint(Surface.Plaster, '#dedbd2');
const red = paint(Surface.Paint, '#b23327');
const white = paint(Surface.Paint, '#e9e8e3');
const dark = paint(Surface.Paint, '#1b1d1f');
const brick = paint(Surface.Brick, '#8a4632');
const steel = paint(Surface.Metal, '#8d979c');
const sandstone = paint(Surface.Stone, '#cfc3a6');
const green = paint(Surface.Metal, '#3f6b5a');
const glow = paint(Surface.Paint, '#ffd9a0');

// ---------- the plant ----------

/** The outline of a cooling tower is a hyperbola: straight beams, turned around an axis. */
const shell = (y: number): number => 7.4 * Math.sqrt(1 + ((y - 31) / 21.2) ** 2);

function coolingTower(b: Builder): void {
  const at: P2 = [0, -13];
  const [low, high] = [4, 42];
  const steps = b.detailed ? 18 : 8;
  const outside = Array.from({ length: steps + 1 }, (_, i): P2 => {
    const y = low + ((high - low) * i) / steps;
    return [shell(y), y];
  });
  const [segments, coarse] = [56, 20];
  b.lathe(at, outside, segments, concrete, 0, coarse);
  // The edge, and the inside down to where nobody can see it.
  const top = shell(high);
  b.lathe(
    at,
    [
      [top, 40.9],
      [top + 0.35, 41],
      [top + 0.35, 42],
      [top - 0.5, 42],
    ],
    segments,
    rim,
    0,
    coarse,
  );
  const inside = outside
    .slice(Math.floor(steps / 2))
    .reverse()
    .map(([r, y]): P2 => [r - 0.5, y]);
  b.lathe(at, inside, segments, paint(Surface.Plaster, '#77756e'), 0, coarse);
  b.lathe(
    at,
    [
      [shell(23), 23],
      [0, 23.1],
    ],
    segments,
    dark,
    0,
    coarse,
  );
  // Two red bands, so that nobody flies into it.
  for (const y of [34, 38]) {
    b.lathe(
      at,
      [
        [shell(y) + 0.06, y],
        [shell(y + 1.8) + 0.06, y + 1.8],
      ],
      segments,
      red,
      0,
      coarse,
    );
  }
  // It stands on slanted legs, and the air comes in between them.
  b.lathe(
    at,
    [
      [12.8, 0],
      [12.8, 0.7],
      [11.6, 0.8],
      [10.3, 0.8],
      [10.3, 4.2],
    ],
    segments,
    dark,
    0,
    coarse,
  );
  b.lathe(
    at,
    [
      [12.9, 0],
      [12.9, 0.75],
      [12.2, 0.75],
    ],
    segments,
    concrete,
    0,
    coarse,
  );
  const legs = 28;
  for (let i = 0; i < legs; i++) {
    const point = (k: number, r: number, y: number): P3 => {
      const a = (k * Math.PI) / legs;
      return [Math.sin(a) * r, y, at[1] + Math.cos(a) * r];
    };
    b.strut(point(2 * i, 12.4, 0.6), point(2 * i + 1, 11.95, 4.3), 0.45, concrete);
    b.strut(point(2 * i + 2, 12.4, 0.6), point(2 * i + 1, 11.95, 4.3), 0.45, concrete);
  }
}

/** The casing of a turbine. It lies flat on the roof of its hall, open at the top so that one can see it turn. */
function turbine(b: Builder): void {
  const at: P2 = [0, -4];
  const turn = (profile: readonly P2[], m = green): void => {
    b.lathe(at, profile, 36, m, 0, 14);
  };
  turn([
    [3.95, 0],
    [3.95, 1.5],
    [3.75, 1.9],
    [3.5, 1.9],
  ]);
  // From inside, downward.
  turn(
    [
      [3.5, 1.9],
      [3.4, 0.4],
      [0, 0.35],
    ],
    dark,
  );
  for (let i = 0; b.detailed && i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const p = (r: number, y: number): P3 => [Math.sin(a) * r, y, at[1] + Math.cos(a) * r];
    b.strut(p(3.96, 0), p(3.96, 1.55), 0.2, steel);
  }
}

/** What turns in it: many blades, and one of them red, or nobody would see how fast. */
function rotor(b: Builder): void {
  const at: P2 = [0, -3.5];
  flatBlades(b, at, [0.05, 0.5], { count: 14, hub: 0.8, radius: 3.35, wide: 0.34, bent: 0.3 }, [
    paint(Surface.Metal, '#c3cbcd'),
    red,
  ]);
  b.lathe(
    at,
    [
      [1.05, 0.1],
      [1.05, 0.5],
      [0.6, 0.68],
      [0, 0.7],
    ],
    20,
    steel,
    0,
    10,
  );
}

const HALL_WINDOWS: Grid = {
  bay: HALL.bay,
  share: 0.62,
  sill: 0.8,
  head: 0.8,
  fill: 'grid',
  arch: 'segment',
  frame: P.steel,
  depth: 0.35,
  columns: 2,
  rows: 5,
};

/** A machine hall: brick, tall windows, and a flat roof for the turbine. */
function hall(b: Builder): void {
  const block = { x: [-6.2, 6.2], z: [-8.8, -0.2] } as const;
  storeys(b, { ...block, y: 0, floors: 1, floor: 7 }, HALL_WINDOWS, brick);
  for (const [f, width] of wallsOf(block, 0)) {
    b.block(f, [0, width], [0, 0.6], [0, 0.12], P.socle);
  }
  ledge(b, block, 7, 0.45, 0.25, sandstone, P.roofing);
}

/** The light in a window: panes, so the bars between them stay dark. */
function light(columns: number, rows: number): (model: P3) => (b: Builder) => void {
  return ([width, height, depth]) =>
    (b) => {
      // Behind the frame of the window up close, in front of the flat one from afar.
      const f = frame(-width / 2, 0, b.detailed ? -depth + 0.13 : -0.02);
      const [wide, high] = [width / columns, height / rows];
      const bar = b.detailed ? 0.05 : 0;
      for (let i = 0; i < columns; i++) {
        for (let k = 0; k < rows; k++) {
          b.face(
            f,
            i * wide + bar,
            (i + 1) * wide - bar,
            k * high + bar,
            (k + 1) * high - bar,
            0,
            glow,
          );
        }
      }
    };
}

/** A mast for the power lines. */
function pylon(b: Builder): void {
  const mid = -2;
  const half = (y: number): number => 1.8 * (1 - y / 27);
  const leg = (sx: number, sz: number, y: number): P3 => [sx * half(y), y, mid + sz * half(y)];
  const sides = [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, -1],
  ] as const;
  const levels = [0, 4.5, 8.5, 12, 15, 17.8, 20.4, 23.6];
  sides.forEach(([sx, sz], i) => {
    const [nx, nz] = sides[(i + 1) % 4] ?? [sx, sz];
    b.strut(leg(sx, sz, 0), leg(sx, sz, 23.6), b.detailed ? 0.2 : 0.45, steel);
    levels.slice(1).forEach((y, k) => {
      const below = levels[k] ?? 0;
      b.strut(leg(sx, sz, below), leg(nx, nz, y), 0.12, steel);
      b.strut(leg(nx, nz, below), leg(sx, sz, y), 0.12, steel);
    });
  });
  // The arms reach to the front and back, because the lines run along the street.
  for (const y of [17.8, 20.4]) {
    b.box([-0.2, 0.2], [y - 0.2, y + 0.25], [mid - 2, mid + 2], steel);
  }
  b.box([-4.2, 4.2], [20.2, 20.7], [mid - 0.25, mid + 0.25], steel);
  b.box([-3.2, 3.2], [16, 16.45], [mid - 0.25, mid + 0.25], steel);
}

/** Three lines that hang between two masts. */
function wires(b: Builder): void {
  const n = b.detailed ? 12 : 6;
  const at = (i: number, z: number): P3 => {
    const t = -1 + (2 * i) / n;
    return [t * 8, 1.6 + 2.2 * t * t, z];
  };
  for (const z of [-2.2, -4, -5.8]) {
    for (let i = 0; i < n; i++) {
      b.strut(at(i, z), at(i + 1, z), b.detailed ? 0.24 : 0.44, dark);
    }
  }
}

// ---------- in front of the plant ----------

const gray = paint(Surface.Paint, '#8f979b');
const lightGray = paint(Surface.Paint, '#b4babc');
const porcelain = paint(Surface.Ceramic, '#7a4630');

/** An insulator: a stack of disks. */
function insulator(b: Builder, x: number, y: number, z: number, high: number): void {
  const n = b.detailed ? 5 : 1;
  for (let i = 0; i < n; i++) {
    const low = y + (i * high) / n;
    b.lathe(
      [x, z],
      [
        [0.22, low],
        [0.42, low + high / n / 3],
        [0.22, low + high / n],
      ],
      10,
      porcelain,
    );
  }
}

/** The yard of the substation: gravel, a fence, and two gantries that carry the lines in. */
function substation(b: Builder): void {
  const [width, , depth] = MODELS.substation;
  const half = width / 2;
  b.box([-half, half], [0, 0.12], [-depth, 0], paint(Surface.Gravel, '#8f8a7e'));
  for (const [f, w] of wallsOf({ x: [-half, half], z: [-depth, 0] }, 0.12)) {
    b.railing(f, [0, w], 0, 2.2, 0, P.steel);
  }
  for (const z of [-41.5, -24]) {
    for (const x of [-half + 1.5, 0, half - 1.5]) {
      b.box([x - 0.35, x + 0.35], [0, 12.5], [z - 0.35, z + 0.35], steel);
    }
    b.box([-half + 1, half - 1], [12, 12.9], [z - 0.45, z + 0.45], steel);
    for (let i = 0; i < 9; i++) {
      const x = -half + 4 + (i * (width - 8)) / 8;
      insulator(b, x, 10.3, z, 1.7);
    }
  }
  // The bars between the two, one per insulator.
  for (let i = 0; i < 9; i++) {
    const x = -half + 4 + (i * (width - 8)) / 8;
    b.strut([x, 10.4, -41.5], [x, 10.4, -24], b.detailed ? 0.14 : 0.42, dark);
  }
  b.box([-half + 1.2, -half + 5], [0.1, 3.4], [-6, -1.4], lightGray, P.zinc);
}

/** A gray box with ribs that give off its heat, a tank on top, and three insulators. */
function transformer(b: Builder): void {
  b.box([-4.3, 4.3], [0, 0.5], [-9.7, -0.3], concrete);
  b.box([-2.9, 2.9], [0.5, 5.4], [-8.3, -1.4], gray, lightGray);
  b.box([-3.1, 3.1], [5.4, 5.7], [-8.5, -1.2], lightGray);
  const ribs = b.detailed ? 11 : 4;
  for (const side of [-1, 1]) {
    for (let i = 0; i < ribs; i++) {
      const z = -8 + (i * 6.3) / (ribs - 1);
      const x: P2 = side < 0 ? [-4.1, -2.9] : [2.9, 4.1];
      b.box(x, [1, 5], [z - (b.detailed ? 0.12 : 0.5), z + (b.detailed ? 0.12 : 0.5)], gray);
    }
  }
  for (const x of [-1.9, 0, 1.9]) {
    insulator(b, x, 5.7, -3.2, 2.6);
  }
  // The tank for oil lies across, on two feet.
  const n = b.detailed ? 14 : 8;
  const at = (k: number, x: number): P3 => {
    const a = (2 * Math.PI * k) / n;
    return [x, 7 + Math.sin(a) * 0.75, -6.6 + Math.cos(a) * 0.75];
  };
  for (let k = 0; k < n; k++) {
    b.quad([at(k + 1, -2.6), at(k + 1, 2.6), at(k, 2.6), at(k, -2.6)], lightGray);
    for (const x of [-2.6, 2.6]) {
      const middle: P3 = [x, 7, -6.6];
      const [p, q] = x > 0 ? [at(k + 1, x), at(k, x)] : [at(k, x), at(k + 1, x)];
      b.quad([middle, p, q, q], gray);
    }
  }
  for (const x of [-1.7, 1.7]) {
    b.box([x - 0.2, x + 0.2], [5.7, 6.5], [-7, -6.2], gray);
  }
}

/** A white container full of cells, with a strip of light at its end and fans on its roof. */
function batteryBox(b: Builder): void {
  const shell = paint(Surface.Paint, '#eceeed');
  const [x0, x1] = [-2.35, 2.35];
  b.box([x0, x1], [0, 0.35], [-11.8, -0.2], P.steel);
  b.box([x0, x1], [0.35, 5], [-11.8, -0.15], shell);
  // Doors along the side, and the dark slot of the light.
  const front = frame(0, 0, -0.15);
  b.face(front, -1.85, 1.85, 3.45, 4.65, 0.03, LAMP);
  b.face(front, -1.6, 1.6, 0.8, 3, 0.03, paint(Surface.Paint, '#d3d8d7'));
  for (const side of [-1, 1]) {
    const f = frame(side * x1, 0, side < 0 ? -11.8 : -0.15, (side * Math.PI) / 2);
    for (let i = 0; i < 4; i++) {
      b.block(
        f,
        [0.5 + i * 2.8, 2.9 + i * 2.8],
        [0.7, 4.6],
        [0, 0.05],
        paint(Surface.Paint, '#d9dedd'),
      );
      for (let k = 0; b.detailed && k < 6; k++) {
        b.block(
          f,
          [0.8 + i * 2.8, 2.6 + i * 2.8],
          [1 + k * 0.28, 1.12 + k * 0.28],
          [0.05, 0.09],
          gray,
        );
      }
    }
  }
  for (const z of [-3.2, -8.6]) {
    b.box([-1.5, 1.5], [5, 5.25], [z - 1.5, z + 1.5], gray);
    disk(b, [0, z], [0, 1.2], 5.3, dark, 10);
  }
}

/** A post for charging, as for cars. */
function charger(b: Builder): void {
  b.box([-1.4, 1.4], [0, 0.4], [-2.3, -0.1], concrete);
  b.box([-1.1, 1.1], [0.4, 5.9], [-1.9, -0.2], white, P.steel);
  const f = frame(0, 0, -0.2);
  b.face(f, -0.8, 0.8, 2.7, 5.3, 0.04, dark);
  ring(b, [0, 1.6], [0, 0.45], -0.12, P.steel);
}

/** How a table of solar panels leans toward the south: a point at u from the left, v from its lower edge. */
const table = (u: number, v: number, out = 0): P3 => [
  u,
  0.9 + v * 3.3 + out * 0.8,
  -0.4 - v * 4.9 + out * 0.6,
];
const sheet = (b: Builder, [u0, u1]: P2, [v0, v1]: P2, out: number, m = LAMP): void => {
  b.quad([table(u0, v0, out), table(u1, v0, out), table(u1, v1, out), table(u0, v1, out)], m);
};

function solarPanel(b: Builder): void {
  const cells = paint(Surface.Metal, '#1d2f55');
  sheet(b, [-3.9, 3.9], [0, 1], 0, paint(Surface.Metal, '#c9ced0'));
  const [columns, rows] = [4, 2];
  for (let i = 0; i < columns; i++) {
    for (let k = 0; k < rows; k++) {
      const u = -3.8 + (i * 7.6) / columns;
      sheet(
        b,
        [u + 0.06, u + 7.6 / columns - 0.06],
        [k / rows + 0.02, (k + 1) / rows - 0.02],
        0.05,
        cells,
      );
    }
  }
  // Its back and its feet.
  b.quad([table(3.9, 0), table(-3.9, 0), table(-3.9, 1), table(3.9, 1)], gray);
  for (const u of [-2.6, 2.6]) {
    b.strut([u, 0, -1.6], table(u, 0.24), b.detailed ? 0.2 : 0.42, steel);
    b.strut([u, 0, -4.3], table(u, 0.78), b.detailed ? 0.2 : 0.42, steel);
  }
}

/** What shines on it: the same cells, so that the grid between them stays visible. */
function solarLight(b: Builder): void {
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 2; k++) {
      const u = -3.6 + i * 1.8;
      sheet(b, [u + 0.08, u + 1.72], [k / 2 + 0.03, (k + 1) / 2 - 0.03], 0.12);
    }
  }
}

// ---------- the ground ----------

function powerSite(b: Builder): void {
  const [width, , depth] = MODELS.powerSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], paint(Surface.Slabs, '#a29c90'));
  b.box(
    [-half + 0.5, half - 0.5],
    [PLINTH, PLINTH + 0.06],
    [-depth + 0.5, -63],
    paint(Surface.Gravel, '#8a857a'),
  );
  // The solar panels stand on a meadow.
  b.box([24, half - 1], [PLINTH, PLINTH + 0.05], [-49, -3], P.lawn);
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  powerSite: { build: powerSite },
  coolingTower: { build: coolingTower },
  steam: {
    build: (b) => {
      ball(b, [0, 6, -6], 5.8, white);
    },
    made: 'steam',
  },
  turbine: { build: turbine },
  rotor: { build: rotor },
  hall: { build: hall },
  hallLight: { build: light(2, 5)(MODELS.hallLight) },
  pylon: { build: pylon },
  wires: { build: wires },
  substation: { build: substation },
  transformer: { build: transformer },
  transformerLight: { build: slab(MODELS.transformerLight) },
  batteryBox: { build: batteryBox },
  batteryLight: { build: slab(MODELS.batteryLight) },
  charger: { build: charger },
  chargerLight: { build: slab(MODELS.chargerLight) },
  solarPanel: { build: solarPanel },
  solarLight: { build: solarLight },
};
