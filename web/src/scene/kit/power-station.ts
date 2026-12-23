import { PLINTH } from '../../layout/landmark';
import { FOYER, HALL, MODELS, POSTERS } from '../../layout/power-station';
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
import {
  ball,
  blades,
  ledge,
  P,
  ring,
  storeys,
  wallsOf,
  type Grid,
  type LandmarkBuild,
} from './parts';

// The power station with its cooling towers, and the cinema in front of it, in the style of Kino International in
// the Karl-Marx-Allee. Which model means what is decided in layout/power-station.ts, which also has their sizes.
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

/** The open casing of a turbine, on the roof of its hall so that it can be seen. */
function turbine(b: Builder): void {
  const mid: P2 = [0, 3.5];
  const n = b.detailed ? 28 : 12;
  const at = (r: number, k: number, z: number): P3 => {
    const a = (2 * Math.PI * k) / n;
    return [Math.cos(a) * r, mid[1] + Math.sin(a) * r, z];
  };
  for (let k = 0; k < n; k++) {
    b.quad([at(3.1, k, -0.2), at(3.1, k, -2.2), at(3.1, k + 1, -2.2), at(3.1, k + 1, -0.2)], green);
    b.quad([at(2.8, k + 1, -0.2), at(2.8, k + 1, -2), at(2.8, k, -2), at(2.8, k, -0.2)], steel);
  }
  ring(b, mid, [2.8, 3.1], -0.2, green);
  ring(b, mid, [0, 2.9], -2, dark);
  b.box([-3.3, 3.3], [0, 0.5], [-2.3, -0.1], P.iron);
}

/** What turns in it: many blades, and one of them red, or nobody would see how fast. */
function rotor(b: Builder): void {
  const mid: P2 = [0, 2.8];
  blades(b, mid, { count: 11, hub: 0.8, radius: 2.7, wide: 0.42 }, [-0.7, -0.3], [steel, red]);
  ring(b, [0, 5.1], [0, 0.3], -0.1, red);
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

/** A machine hall: brick, tall windows and a skylight along the ridge. */
function hall(b: Builder): void {
  const block = { x: [-6.2, 6.2], z: [-8.8, -0.2] } as const;
  storeys(b, { ...block, y: 0, floors: 1, floor: 7 }, HALL_WINDOWS, brick);
  for (const [f, width] of wallsOf(block, 0)) {
    b.block(f, [0, width], [0, 0.6], [0, 0.12], P.socle);
  }
  ledge(b, block, 7, 0.45, 0.25, sandstone, P.roofing);
  b.box([-5, 5], [7.45, 8.7], [-6, -3], P.steel, P.zinc);
  const f = frame(-5, 7.45, -3);
  b.face(f, 0.3, 9.7, 0.2, 1.05, 0.03, paint(Surface.Pane, '#5c6c76'));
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

/** The track where coal waits. */
function siding(b: Builder): void {
  b.box([-6.4, 6.4], [0, 0.14], [-2.4, -0.2], paint(Surface.Gravel, '#6d6860'));
  for (let i = 0; b.detailed && i < 17; i++) {
    b.box(
      [-6.3 + i * 0.78, -6.05 + i * 0.78],
      [0.14, 0.22],
      [-2.2, -0.4],
      paint(Surface.Wood, '#4d3b2c'),
    );
  }
  for (const z of [-2, -0.7]) {
    b.box([-6.4, 6.4], [0.2, 0.36], [z - 0.05, z + 0.05], P.iron);
  }
}

function wagon(b: Builder, r: Random): void {
  const coal = paint(Surface.Gravel, '#26241f');
  b.box([-1.35, 1.35], [0.55, 1.75], [-2.1, -0.1], paint(Surface.Paint, '#7a3b2a'));
  for (let i = 0; i < 5; i++) {
    const x = -0.9 + i * 0.45;
    b.lathe(
      [x, -1.1],
      [
        [0.45, 1.72],
        [0.3, 2 + r() * 0.25],
        [0, 2.3],
      ],
      7,
      coal,
    );
  }
  for (const x of [-0.85, 0.85]) {
    b.box([x - 0.3, x + 0.3], [0, 0.6], [-1.95, -0.25], P.iron);
  }
}

// ---------- the control strip ----------

/** Three tall slots, dark until the load fills them from below. */
function loadTower(b: Builder): void {
  const block = { x: [-4.3, 4.3], z: [-8.7, -0.2] } as const;
  b.box(block.x, [0, 36], block.z, brick, P.roofing);
  ledge(b, block, 36, 0.7, 0.2, sandstone, P.roofing);
  b.box([-2.5, 2.5], [36.7, 37.9], [-6.5, -2.5], P.zinc);
  const f = frame(0, 0, -0.2);
  for (const u of [-2.5, 0, 2.5]) {
    b.block(f, [u - 1, u + 1], [3.7, 34.3], [0, 0.08], sandstone);
    b.face(f, u - 0.75, u + 0.75, 4, 34, 0.11, dark);
  }
  // Marks for a quarter, half and three quarters.
  for (const y of [11.5, 19, 26.5]) {
    b.block(f, [-4, 4], [y - 0.1, y + 0.1], [0, 0.19], white);
  }
}

const loadBar = (b: Builder): void => {
  b.box([-0.75, 0.75], [0, 30], [-0.28, -0.05], glow);
};

function controlRoom(b: Builder): void {
  const block = { x: [-25.8, 25.8], z: [-13.8, -0.2] } as const;
  storeys(
    b,
    { ...block, y: 0, floors: 1, floor: 9 },
    { bay: 3.4, share: 0.8, sill: 1.2, head: 3.2, fill: 'modern', frame: P.steel, depth: 0.25 },
    paint(Surface.Ceramic, '#7f9c93'),
    true,
  );
  b.wall(frame(-25.8, 0, -0.2), [0, 51.6], [0, 9], [], paint(Surface.Ceramic, '#7f9c93'));
  ledge(b, block, 9, 0.5, 0.4, rim, P.roofing);
  for (const x of [-17, -4, 12]) {
    b.box([x - 1.6, x + 1.6], [9.5, 10], [-9, -6], P.zinc);
  }
}

/** A part of a ring that looks to the front. Angles from the top, to the left. */
function arc(b: Builder, [r0, r1]: P2, [a0, a1]: P2, z: number, m: Paint): void {
  const n = Math.max(1, Math.ceil(((a1 - a0) / Math.PI) * (b.detailed ? 24 : 12)));
  const at = (r: number, k: number): P3 => {
    const a = a0 + ((a1 - a0) * k) / n;
    return [-Math.sin(a) * r, 3.3 + Math.cos(a) * r, z];
  };
  for (let k = 0; k < n; k++) {
    b.quad([at(r1, k), at(r1, k + 1), at(r0, k + 1), at(r0, k)], m);
  }
}

const REACH = 0.75 * Math.PI;

function dial(b: Builder): void {
  arc(b, [0, 3.25], [0, 2 * Math.PI], -0.28, P.iron);
  arc(b, [0, 2.95], [0, 2 * Math.PI], -0.2, white);
  // From all right on the left to trouble on the right.
  arc(b, [2.3, 2.75], [-REACH * 0.1, REACH], -0.14, paint(Surface.Paint, '#5f9a6d'));
  arc(b, [2.3, 2.75], [-REACH * 0.55, -REACH * 0.1], -0.14, paint(Surface.Paint, '#dca63a'));
  arc(b, [2.3, 2.75], [-REACH, -REACH * 0.55], -0.14, red);
  for (let i = 0; b.detailed && i <= 10; i++) {
    const a = REACH - (i * 2 * REACH) / 10;
    arc(b, [1.9, 2.75], [a - 0.02, a + 0.02], -0.1, dark);
  }
}

function needle(b: Builder): void {
  b.quad(
    [
      [-0.24, 2.6, -0.05],
      [0.24, 2.6, -0.05],
      [0.06, 5.9, -0.05],
      [-0.06, 5.9, -0.05],
    ],
    dark,
  );
  arc(b, [0, 0.42], [0, 2 * Math.PI], -0.02, dark);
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

// ---------- the cinema ----------

/** The letters over the front: strokes from one point to another, in a field of 1 by 1. */
const LETTERS: readonly (readonly (readonly [P2, P2])[])[] = [
  [
    [
      [0, 0],
      [0, 1],
    ],
    [
      [0, 0.45],
      [0.8, 1],
    ],
    [
      [0.25, 0.6],
      [0.85, 0],
    ],
  ],
  [
    [
      [0.4, 0],
      [0.4, 1],
    ],
  ],
  [
    [
      [0, 0],
      [0, 1],
    ],
    [
      [0, 1],
      [0.85, 0],
    ],
    [
      [0.85, 0],
      [0.85, 1],
    ],
  ],
  [
    [
      [0, 0.1],
      [0, 0.9],
    ],
    [
      [0.85, 0.1],
      [0.85, 0.9],
    ],
    [
      [0.05, 1],
      [0.8, 1],
    ],
    [
      [0.05, 0],
      [0.8, 0],
    ],
  ],
];

function cinema(b: Builder): void {
  const upper = { x: [-21.5, 21.5], z: [-37, -1] } as const;
  // The ground floor stands back, so the upper one hangs over the entrance.
  const ground = { x: [-18, 18], z: [-36, -9] } as const;
  storeys(
    b,
    { ...ground, y: 0, floors: 1, floor: 4.6 },
    { bay: 3, share: 0.92, sill: 0.15, head: 0.4, fill: 'shop', frame: P.steel, depth: 0.2 },
    sandstone,
  );
  for (const x of [-15, -5, 5, 15]) {
    b.lathe(
      [x, -4],
      [
        [0.4, 0],
        [0.4, 4.7],
      ],
      12,
      white,
    );
  }
  b.box([-22, 22], [4.6, 5.2], [-37.5, -0.5], rim);
  // The glass front of the foyer, between two closed walls.
  const f = frame(-21.5, 5.2, -1);
  const pane = (43 - FOYER.windows * FOYER.bay) / 2;
  b.wall(
    f,
    [0, 43],
    [0, 9.4],
    Array.from({ length: FOYER.windows }, (_, i) => ({
      u0: pane + i * FOYER.bay + 0.15,
      u1: pane + (i + 1) * FOYER.bay - 0.15,
      v0: FOYER.floor - 5.2,
      v1: FOYER.floor - 5.2 + 5.6,
      fill: 'grid',
      frame: P.steel,
      depth: 0.5,
      columns: 1,
      rows: 3,
    })),
    sandstone,
  );
  // Closed walls with reliefs of cast stone on the sides.
  for (const [side, width] of wallsOf(upper, 5.2).slice(1)) {
    b.face(side, 0, width, 0, 9.4, 0, sandstone);
    const columns = Math.round(width / 5);
    for (let i = 0; i < columns; i++) {
      for (const v of [0.6, 5]) {
        const u = ((i + 0.5) * width) / columns;
        b.block(side, [u - 2.2, u + 2.2], [v, v + 3.9], [0, 0.18], rim);
        for (let k = 0; b.detailed && k < 4; k++) {
          const low = v + 0.35 + k * 0.85;
          const shifted = ((i * 3 + k * 5) % 4) * 0.35;
          b.block(
            side,
            [u - 1.8 + shifted, u + 0.4 + shifted],
            [low, low + 0.55],
            [0.18, 0.42],
            sandstone,
          );
        }
      }
    }
  }
  ledge(b, upper, 14.6, 0.7, 0.5, rim, P.roofing);
  // The hall itself is higher than the foyer.
  const auditorium = { x: [-15, 15], z: [-35, -14] } as const;
  b.box(auditorium.x, [15.3, 18.2], auditorium.z, sandstone);
  ledge(b, auditorium, 18.2, 0.5, 0.3, rim, P.roofing);
  LETTERS.forEach((strokes, i) => {
    const point = ([u, v]: P2): P3 => [-7.4 + i * 4 + u * 3, 15.8 + v * 2.7, -2];
    for (const [from, to] of strokes) {
      b.strut(point(from), point(to), 0.6, red);
    }
  });
}

/** A Freiluftkino: a screen in a frame, and benches in front of it. */
function openAir(b: Builder): void {
  const z = -12.4;
  for (const x of [-6.4, 6.4]) {
    b.box([x - 0.25, x + 0.25], [0, 7.3], [z - 0.25, z + 0.25], P.steel);
    b.strut([x, 5.5, z], [x, 0, z + 2.4], 0.2, P.steel);
  }
  b.box([-6.4, 6.4], [1.6, 7.3], [z - 0.1, z + 0.1], white);
  b.box([-6.6, 6.6], [7, 7.35], [z - 0.3, z + 0.3], P.steel);
  for (let i = 0; i < 5; i++) {
    for (const x of [-3.4, 3.4]) {
      const at = -8.4 + i * 1.7;
      b.box([x - 2.9, x + 2.9], [0.35, 0.8], [at - 0.45, at], paint(Surface.Wood, '#9a7448'));
    }
  }
}

/** A wall with frames for posters. */
function billboard(b: Builder): void {
  const f = frame(0, 0, -0.5);
  b.box([-10.9, 10.9], [0, 9.5], [-1.1, -0.5], P.steel);
  for (let i = 0; i < POSTERS.columns; i++) {
    const u = (i - (POSTERS.columns - 1) / 2) * POSTERS.apart;
    for (const v of [0.8, 5]) {
      b.face(f, u - 1.5, u + 1.5, v, v + 3.7, 0.08, paint(Surface.Paint, '#4a4f52'));
    }
  }
}

/** Painted by hand, as at the real one: a sky, something in front of it, and lines of text. */
function poster(
  sky: string,
  thing: string,
  shape: 'sun' | 'towers' | 'face',
): (b: Builder) => void {
  return (b) => {
    const f = frame(0, 0, -0.1);
    const m = paint(Surface.Paint, thing);
    b.face(f, -1.45, 1.45, 0.05, 3.65, 0, paint(Surface.Paint, sky));
    if (shape === 'towers') {
      [1.5, 2.3, 1.1, 1.9].forEach((high, i) => {
        b.face(f, -1.2 + i * 0.62, -0.7 + i * 0.62, 0.9, 0.9 + high, 0.03, m);
      });
    } else {
      const [y, radius] = shape === 'sun' ? [2.4, 0.8] : [2, 1];
      const n = 14;
      const at = (k: number): P3 => {
        const a = (2 * Math.PI * k) / n;
        return [
          Math.cos(a) * radius * (shape === 'face' ? 0.75 : 1),
          y + Math.sin(a) * radius,
          -0.07,
        ];
      };
      for (let k = 0; k < n; k++) {
        b.quad([[0, y, -0.07], at(k), at(k + 1), at(k + 1)], m);
      }
    }
    b.face(f, -1.1, 1.1, 0.4, 0.65, 0.03, white);
    b.face(f, -0.7, 0.7, 0.2, 0.3, 0.03, white);
  };
}

// ---------- the ground ----------

function powerSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.powerSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], paint(Surface.Slabs, '#a29c90'));
  b.box(
    [-half + 0.5, half - 0.5],
    [PLINTH, PLINTH + 0.06],
    [-depth + 0.5, -89],
    paint(Surface.Gravel, '#8a857a'),
  );
  // Low beds on the square, so that nothing hides the dials behind it.
  for (const z of [-24, -47]) {
    b.box([17.6, 47.4], [PLINTH, PLINTH + 0.35], [z - 7.4, z + 7.4], sandstone);
    b.box([18, 47], [PLINTH, PLINTH + 0.42], [z - 7, z + 7], P.lawn);
  }
  // A lawn on both sides of the square in front of the cinema.
  for (const s of [-1, 1]) {
    const x: P2 = s < 0 ? [-60, -53.5] : [53.5, 60];
    b.box(x, [PLINTH, PLINTH + 0.12], [-59, -4], P.lawn);
    for (let i = 0; i < 6; i++) {
      tree(b, r, s * 56.8, -9 - i * 9, 8.5 + r() * 2.5, PLINTH);
    }
  }
}

function shed(b: Builder): void {
  b.box([-2.8, 2.8], [0, 3.6], [-5.8, -0.2], brick, P.zinc);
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
  siding: { build: siding },
  wagon: { build: wagon },
  loadTower: { build: loadTower },
  loadBar: { build: loadBar },
  controlRoom: { build: controlRoom },
  dial: { build: dial },
  needle: { build: needle },
  pylon: { build: pylon },
  wires: { build: wires },
  cinema: { build: cinema },
  foyerLight: { build: light(1, 3)(MODELS.foyerLight) },
  openAir: { build: openAir },
  billboard: { build: billboard },
  posterA: { build: poster('#2f5d7c', '#f0b440', 'sun') },
  posterB: { build: poster('#d8c39a', '#7c2f2a', 'face') },
  posterC: { build: poster('#8f3a34', '#22282c', 'towers') },
  shed: { build: shed },
};
