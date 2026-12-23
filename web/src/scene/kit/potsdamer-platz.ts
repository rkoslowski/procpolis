import { PLINTH } from '../../layout/landmark';
import { MODELS, STREET } from '../../layout/potsdamer-platz';
import {
  frame,
  paint,
  Surface,
  type Builder,
  type Frame,
  type P2,
  type P3,
  type Paint,
  type Random,
} from './builder';
import { tree } from './park';
import { LAMP, ledge, P, row, storeys, wallsOf, type Grid, type LandmarkBuild } from './parts';

// Potsdamer Platz: a glass tower with a round front, a brick one with a golden crown, the tent roof between them, and
// the student village of shipping containers. Which model means what is decided in layout/potsdamer-platz.ts, which also
// has their sizes. In meters: x from the middle, the front at z = 0.

const steel = paint(Surface.Metal, '#9aa4a8');
const white = paint(Surface.Paint, '#dfe3e2');
const brick = paint(Surface.Brick, '#7b3f31');
const stone = paint(Surface.Stone, '#b9ae9a');
const gold = paint(Surface.Metal, '#d9a93c');
const clay = paint(Surface.Ceramic, '#c98a54');
const cloth = paint(Surface.Paint, '#eef0ee');
const glassWall = paint(Surface.Paint, '#8fa7ad');
const blue = paint(Surface.Seam, '#2f6486');
const red = paint(Surface.Seam, '#a5432f');
const sand = paint(Surface.Seam, '#c79a48');
const yellow = paint(Surface.Paint, '#d9a02b');
const dark = paint(Surface.Paint, '#22272a');
const pavement = paint(Surface.Slabs, '#a59f94');
const street = paint(Surface.Gravel, '#4d4f51');
const line = paint(Surface.Paint, '#d9d6cc');
const deck = paint(Surface.Wood, '#93724e');
const signalGreen = paint(Surface.Paint, '#24523f');

// ---------- the glass tower: round in front, straight behind ----------

const GLASS_HALF = 6.7;
/** Where the round front begins. */
const SHOULDER = -6;
/** The outline from the back on the left, along the front, to the back on the right. */
const OUTLINE: readonly P2[] = [
  [-GLASS_HALF, -13.7],
  ...Array.from({ length: 11 }, (_, i): P2 => {
    const a = -Math.PI / 2 + (Math.PI * i) / 10;
    return [Math.sin(a) * GLASS_HALF, SHOULDER + Math.cos(a) * 5.6];
  }),
  [GLASS_HALF, -13.7],
];

/** The walls along the outline, and the one at the back. */
function glassWalls(y: number): (readonly [Frame, number])[] {
  return OUTLINE.map(([x, z], i) => {
    const [x1, z1] = OUTLINE[(i + 1) % OUTLINE.length] ?? [x, z];
    return [frame(x, y, z, Math.atan2(z - z1, x1 - x)), Math.hypot(x1 - x, z1 - z)];
  });
}

/** A flat top or ledge in the shape of the tower. */
function glassSlab(b: Builder, y: number, m: Paint): void {
  const middle: P3 = [0, y, SHOULDER];
  OUTLINE.forEach(([x, z], i) => {
    const [x1, z1] = OUTLINE[(i + 1) % OUTLINE.length] ?? [x, z];
    b.quad([middle, [x, y, z], [x1, y, z1], middle], m);
  });
}

const curtain: Grid = {
  bay: 2.1,
  share: 0.92,
  sill: 0.75,
  head: 0.12,
  fill: 'modern',
  depth: 0.08,
  frame: steel,
};

function glassFloor(b: Builder): void {
  const [, high] = MODELS.glassFloor;
  for (const [f, width] of glassWalls(0)) {
    b.wall(f, [0, width], [0, high], row(width, 0, high, curtain), white);
    b.block(f, [0, width], [0, 0.22], [0, 0.18], steel);
  }
}

function glassLobby(b: Builder): void {
  const [, high] = MODELS.glassLobby;
  for (const [f, width] of glassWalls(0)) {
    b.wall(
      f,
      [0, width],
      [0, high],
      row(width, 0, high, { ...curtain, sill: 0.25, head: 0.7, fill: 'grid', depth: 0.3 }),
      steel,
    );
  }
  // The canopy over the door.
  b.box([-3, 3], [3.4, 3.7], [-1.4, 0.4], steel);
}

/** Lights behind a band of windows, a hand in front of them. */
function glassLight(b: Builder): void {
  const [, high] = MODELS.glassLight;
  for (const [f, width] of glassWalls(0)) {
    const panes = Math.max(1, Math.round(width / curtain.bay));
    for (let i = 0; i < panes; i++) {
      const pane = width / panes;
      b.face(f, (i + 0.08) * pane, (i + 0.92) * pane, 0.95, high - 0.3, 0.07, LAMP);
    }
  }
}

function glassCrown(b: Builder): void {
  const [, high] = MODELS.glassCrown;
  glassSlab(b, 0.3, P.roofing);
  // The round front goes on above the roof as a screen of glass.
  for (const [f, width] of glassWalls(0).slice(1, 11)) {
    b.block(f, [0, width], [0, 0.3], [-0.2, 0.18], steel);
    b.block(f, [0, width], [0.3, 3.4], [-0.12, 0], glassWall);
    b.face({ ...f, nx: -f.nx, nz: -f.nz }, -width, 0, 0.3, 3.4, 0.12, glassWall);
    b.block(f, [0, width], [3.4, 3.6], [-0.2, 0.1], steel);
  }
  b.box([-4.4, 4.4], [0.3, 2.8], [-12.6, -8], white, P.roofing);
  b.box([-0.14, 0.14], [2.8, high], [-10.4, -10.1], steel);
}

// ---------- the brick tower ----------

const BRICK_BLOCK = { x: [-7.6, 7.6] as P2, z: [-15.6, -0.4] as P2 };
const brickWindows: Grid = {
  bay: 1.9,
  share: 0.5,
  sill: 0.9,
  head: 0.6,
  fill: 'modern',
  depth: 0.3,
  frame: P.green,
  pier: { width: 0.42, out: 0.22, paint: brick },
};

function brickLobby(b: Builder): void {
  const [, high] = MODELS.brickLobby;
  storeys(
    b,
    { ...BRICK_BLOCK, y: 0, floors: 1, floor: high },
    { bay: 3.8, share: 0.62, sill: 0.3, head: 1.1, arch: 'segment', fill: 'shop', depth: 0.5 },
    stone,
  );
  ledge(b, BRICK_BLOCK, high - 0.35, 0.35, 0.3, stone);
}

function brickLight(b: Builder): void {
  const [, high] = MODELS.brickLight;
  for (const [f, width] of wallsOf(BRICK_BLOCK, 0)) {
    for (const { u0, u1, v0, v1 } of row(width, 0, high, brickWindows)) {
      b.face(f, u0 + 0.06, u1 - 0.06, v0 + 0.06, v1 - 0.06, 0.07, LAMP);
    }
  }
}

/** Steps back twice, with golden points along the edges. */
function brickCrown(b: Builder): void {
  const steps: readonly (readonly [inset: number, low: number, high: number])[] = [
    [1.4, 0, 2.6],
    [3.4, 2.6, 5.2],
  ];
  ledge(b, BRICK_BLOCK, 0, 0.3, 0.15, stone, P.roofing);
  for (const [inset, low, high] of steps) {
    const x: P2 = [BRICK_BLOCK.x[0] + inset, BRICK_BLOCK.x[1] - inset];
    const z: P2 = [BRICK_BLOCK.z[0] + inset, BRICK_BLOCK.z[1] - inset];
    storeys(b, { x, z, y: low, floors: 1, floor: high - low }, brickWindows, brick);
    ledge(b, { x, z }, high, 0.2, 0.12, stone, P.roofing);
    for (const [f, width] of wallsOf({ x, z }, high + 0.2)) {
      const n = Math.round(width / 1.6);
      for (let i = 0; i < n; i++) {
        const u = ((i + 0.5) * width) / n;
        b.block(f, [u - 0.24, u + 0.24], [0, 1.1], [-0.5, -0.05], gold);
      }
    }
  }
  b.box([-1.6, 1.6], [5.4, 6.8], [-9.6, -6.4], gold);
}

// ---------- low blocks with fronts of clay ----------

const CLAY_BLOCK = { x: [-5.7, 5.7] as P2, z: [-11.7, -0.3] as P2 };

function clayRoof(b: Builder): void {
  ledge(b, CLAY_BLOCK, 0, 0.3, 0.2, clay, P.roofing);
  b.box([-3, 0], [0.3, 1.9], [-8, -4.5], steel);
  b.box([1.4, 3.6], [0.3, 1.4], [-9, -6], steel);
}

// ---------- the forum below the tent roof ----------

const TENT_Z = -MODELS.forumTent[2] / 2;

function tent(b: Builder): void {
  const at = (r: number, a: number, y: number): P3 => [
    Math.sin(a) * r,
    y,
    TENT_Z + Math.cos(a) * r,
  ];
  // A ring of offices with four ways into the yard.
  const n = 32;
  for (let k = 0; k < n; k++) {
    if (k % 8 === 0) {
      continue;
    }
    const [a0, a1] = [(2 * Math.PI * (k - 0.5)) / n, (2 * Math.PI * (k + 0.5)) / n];
    const wall = (r: number, from: number, to: number, out: 1 | -1): void => {
      const [x0, , z0] = at(r, from, 0);
      const middle = (from + to) / 2;
      const width = 2 * r * Math.sin(Math.abs(to - from) / 2);
      const f = frame(x0, 0, z0, out > 0 ? middle : middle + Math.PI);
      for (let i = 0; i < 5; i++) {
        b.wall(f, [0, width], [i * 4, i * 4 + 4], row(width, i * 4, 4, curtain), glassWall);
      }
    };
    wall(20.6, a0, a1, 1);
    wall(13.6, a1, a0, -1);
    b.quad([at(20.6, a0, 20), at(20.6, a1, 20), at(13.6, a1, 20), at(13.6, a0, 20)], P.roofing);
    for (const [a, way] of [
      [a0, k % 8 === 1],
      [a1, k % 8 === 7],
    ] as const) {
      if (way) {
        const ends: readonly [P3, P3, P3, P3] =
          a === a0
            ? [at(13.6, a, 0), at(20.6, a, 0), at(20.6, a, 20), at(13.6, a, 20)]
            : [at(20.6, a, 0), at(13.6, a, 0), at(13.6, a, 20), at(20.6, a, 20)];
        b.quad(ends, steel);
      }
    }
  }
  // The roof: sails between a ring and a hub that hangs above the middle, open at the top.
  const folds = b.detailed ? 48 : 24;
  const point = (k: number, share: number): P3 => {
    const ridge = k % 2 === 0 ? 1.5 : 0;
    const a = (2 * Math.PI * k) / folds;
    const r = 21.4 - share * 17.6;
    return at(r, a, 23 + ridge * (1 - share) + 11.5 * share ** 1.7);
  };
  for (let k = 0; k < folds; k++) {
    for (let i = 0; i < 4; i++) {
      const [low, high] = [i / 4, (i + 1) / 4];
      const corners = [
        point(k, low),
        point(k + 1, low),
        point(k + 1, high),
        point(k, high),
      ] as const;
      const [p, q, r, s] = corners;
      b.quad([p, q, r, s], cloth);
      b.quad([q, p, s, r], cloth); // seen from below
    }
  }
  for (let k = 0; k < 16; k++) {
    const a = (2 * Math.PI * k) / 16;
    b.strut(at(20.6, a, 19.6), at(21.4, a, 23.4), 0.45, steel);
    b.strut(at(3.8, a, 34.5), [0, 39.4, TENT_Z], 0.42, steel);
  }
  b.lathe(
    [0, TENT_Z],
    [
      [0.2, 27],
      [0.8, 33],
      [0.5, 39.8],
      [0, 40],
    ],
    12,
    steel,
  );
  b.lathe(
    [0, TENT_Z],
    [
      [4.6, 0],
      [4.6, 0.7],
      [4.2, 0.7],
      [0, 0.7],
    ],
    24,
    stone,
  );
}

// ---------- the village ----------

const CRATE_HALF = MODELS.crateBlue[0] / 2;
const CRATE_HIGH = MODELS.crateBlue[1];
/** The middle of each of the four containers side by side. */
const CRATE_ROWS = [-4.75, -1.58, 1.58, 4.75];
const CRATE_WIDE = 2.7;

/** Four containers side by side, with a glass wall at both ends. */
const crates =
  (m: Paint): LandmarkBuild['build'] =>
  (b) => {
    const [z0, z1]: P2 = [-2 * CRATE_HALF + 0.1, -0.1];
    for (const x of CRATE_ROWS) {
      const [x0, x1]: P2 = [x - CRATE_WIDE / 2, x + CRATE_WIDE / 2];
      b.face(frame(x1, 0, z1, Math.PI / 2), 0, z1 - z0, 0, CRATE_HIGH - 0.02, 0, m);
      b.face(frame(x0, 0, z0, -Math.PI / 2), 0, z1 - z0, 0, CRATE_HIGH - 0.02, 0, m);
      b.quad(
        [
          [x0, CRATE_HIGH - 0.02, z1],
          [x1, CRATE_HIGH - 0.02, z1],
          [x1, CRATE_HIGH - 0.02, z0],
          [x0, CRATE_HIGH - 0.02, z0],
        ],
        m,
      );
      for (const f of [frame(x0, 0, z1), frame(x1, 0, z0, Math.PI)]) {
        b.wall(
          f,
          [0, CRATE_WIDE],
          [0, CRATE_HIGH - 0.02],
          [{ u0: 0.2, u1: 2.5, v0: 0.2, v1: 2.35, fill: 'modern', depth: 0.25, frame: dark }],
          m,
        );
      }
    }
  };

function crateLight(b: Builder): void {
  for (const x of CRATE_ROWS) {
    b.face(frame(x, 0, -0.02), -1.1, 1.1, 0.25, 2.3, 0, LAMP);
    b.face(frame(x, 0, -2 * CRATE_HALF + 0.02, Math.PI), -1.1, 1.1, 0.25, 2.3, 0, LAMP);
  }
}

/** A terrace with a railing, some boxes with plants, and the house of the stairs. */
function crateRoof(b: Builder): void {
  const [wide, high, deep] = MODELS.crateRoof;
  const half = wide / 2 - 0.2;
  const block = { x: [-half, half] as P2, z: [-deep + 0.2, -0.2] as P2 };
  b.box(block.x, [0, 0.14], block.z, steel, deck);
  for (const [f, width] of wallsOf(block, 0.14)) {
    b.railing(f, [0, width], 0, 1, -0.05, steel);
  }
  b.box([-half + 0.6, -half + 3.4], [0.14, high], [-deep + 1, -deep + 5], white, P.roofing);
  for (const x of [0.4, 3.4]) {
    b.box([x, x + 2.2], [0.14, 0.7], [-2.2, -1.3], deck, P.lawn);
  }
}

function portalCrane(b: Builder): void {
  const [wide, high, deep] = MODELS.portalCrane;
  const half = wide / 2 - 1.2;
  const [back, front] = [-deep + 2.4, -2.4];
  const girder = high - 5;
  for (const x of [-half, half]) {
    for (const z of [back, front]) {
      b.strut([x, 0.8, z], [x, girder, -deep / 2 + (z < -deep / 2 ? -2.6 : 2.6)], 1.2, yellow);
      b.box([x - 0.9, x + 0.9], [0, 1], [z - 1.6, z + 1.6], dark);
    }
    b.box([x - 0.5, x + 0.5], [6, 7], [back + 0.8, front - 0.8], yellow);
  }
  for (const z of [-deep / 2 - 2.6, -deep / 2 + 2.6]) {
    b.box([-wide / 2, wide / 2], [girder, girder + 2.2], [z - 0.6, z + 0.6], yellow);
  }
  // The trolley, with a container on its ropes.
  const middle = -deep / 2;
  b.box([-5, 1], [girder + 2.2, high], [middle - 3.4, middle + 3.4], dark);
  for (const x of [-7, 3]) {
    b.strut([x * 0.7, girder + 2, middle], [x, 29, middle], 0.42, dark);
  }
  b.box([-8.1, 4.1], [26.4, 29], [middle - 1.25, middle + 1.25], red);
  // Those that wait below it.
  const waiting = [blue, sand, red, blue, sand, blue];
  waiting.forEach((m, i) => {
    const [x, y] = [i % 2 === 0 ? -6.3 : 6.3, Math.floor(i / 4) * 2.6];
    const z = middle + (Math.floor((i % 4) / 2) - 0.5) * 3.2;
    b.box([x - 6.1, x + 6.1], [y, y + 2.58], [z - 1.25, z + 1.25], m);
  });
}

// ---------- the ground ----------

/** The first traffic light of the city, on its tower with five sides. */
function trafficTower(b: Builder, x: number, z: number): void {
  const y = PLINTH;
  for (let k = 0; k < 5; k++) {
    const a = (2 * Math.PI * k) / 5;
    const [dx, dz] = [Math.sin(a) * 1.3, Math.cos(a) * 1.3];
    b.strut([x + dx, y, z + dz], [x + dx, y + 5.4, z + dz], 0.45, signalGreen);
  }
  b.lathe(
    [x, z],
    [
      [1.9, y + 5.4],
      [1.9, y + 7.9],
      [2.3, y + 8],
      [0.3, y + 9],
      [0, y + 9.2],
    ],
    5,
    signalGreen,
    Math.PI / 5,
  );
  for (let k = 0; k < 5; k++) {
    const a = (2 * Math.PI * (k + 0.5)) / 5 + Math.PI / 5;
    b.face(
      frame(x + Math.sin(a) * 1.58, y, z + Math.cos(a) * 1.58, a),
      -0.6,
      0.6,
      5.9,
      7.1,
      0,
      line,
    );
  }
}

function platzSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.platzSite;
  const half = width / 2;
  const top = PLINTH;
  b.box([-half, half], [0, top], [-depth, 0], pavement);
  const [left, right] = STREET;
  b.box([left, right], [top, top + 0.06], [-depth, 0], street);
  const middle = (left + right) / 2;
  for (let z = -depth + 3; z < -5; z += 8) {
    b.box([middle - 0.15, middle + 0.15], [top + 0.06, top + 0.1], [z, z + 4], line);
  }
  trafficTower(b, 51, -5);
  // A village on a meadow, with a path of wood, and the yard of its crane.
  b.box([right + 1, half - 1], [top, top + 0.1], [-depth + 1, -40], P.lawn);
  b.box([right + 1, half - 1], [top, top + 0.18], [-41, -39.4], deck);
  b.box([right + 1, half - 1], [top, top + 0.16], [-38.6, -2], P.path);
  // A row of lime trees, between the towers and the tent.
  for (let i = 0; i < 15; i++) {
    tree(b, r, 5, -8 - i * 12, 7 + r() * 2, top);
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  platzSite: { build: platzSite },
  glassLobby: { build: glassLobby },
  glassFloor: { build: glassFloor },
  glassLight: { build: glassLight },
  glassCrown: { build: glassCrown },
  brickLobby: { build: brickLobby },
  brickFloor: {
    build: (b) => {
      const [, floor] = MODELS.brickFloor;
      storeys(b, { ...BRICK_BLOCK, y: 0, floors: 1, floor }, brickWindows, brick);
    },
  },
  brickLight: { build: brickLight },
  brickCrown: { build: brickCrown },
  clayFloor: {
    build: (b) => {
      const [, floor] = MODELS.clayFloor;
      const windows: Grid = { bay: 2.4, share: 0.6, sill: 0.9, head: 0.5, fill: 'modern' };
      storeys(b, { ...CLAY_BLOCK, y: 0, floors: 1, floor }, windows, clay);
      ledge(b, CLAY_BLOCK, 0, 0.25, 0.15, white);
    },
  },
  clayRoof: { build: clayRoof },
  forumTent: { build: tent },
  crateBlue: { build: crates(blue) },
  crateRed: { build: crates(red) },
  crateSand: { build: crates(sand) },
  crateLight: { build: crateLight },
  crateRoof: { build: crateRoof },
  portalCrane: { build: portalCrane },
  platzKiosk: {
    build: (b) => {
      b.box([-2.8, 2.8], [0, 3.8], [-5.8, -0.2], stone, P.roofing);
    },
  },
};
