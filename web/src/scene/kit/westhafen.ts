import { PLINTH } from '../../layout/landmark';
import { BOARD, MODELS, WATER } from '../../layout/westhafen';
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
import { LAMP, ledge, P, storeys, type Grid, type LandmarkBuild } from './parts';

// The Westhafen: a basin with ships, cranes, and the brick warehouse with its tower. Which model means what is decided
// in layout/westhafen.ts, which also has their sizes. In meters: x from the middle, the front at z = 0.

const brick = paint(Surface.Brick, '#8f4f38');
const stone = paint(Surface.Stone, '#b3aa98');
const quay = paint(Surface.Slabs, '#9a948a');
const wall = paint(Surface.Stone, '#6e6a63');
const water = paint(Surface.Metal, '#2d4b57');
const hullRed = paint(Surface.Paint, '#8c2f26');
const hullBlack = paint(Surface.Paint, '#23282d');
const white = paint(Surface.Paint, '#e8e6df');
const deck = paint(Surface.Wood, '#8a6a49');
const cover = paint(Surface.Seam, '#7c5a43');
const yellow = paint(Surface.Paint, '#d49a2a');
const dark = paint(Surface.Paint, '#1b1e20');
const concrete = paint(Surface.Plaster, '#a9a498');

// ---------- a ship, with its bow to the left ----------

const MID = -MODELS.ship[2] / 2;
const HALF = MODELS.ship[0] / 2;
/** Half the width of the hull at deck level and at the keel, along the ship. */
const STATIONS: readonly (readonly [x: number, deck: number, keel: number, top: number])[] = [
  [-HALF, 0.15, 0, 8.4],
  [-27, 3.4, 0.6, 7.6],
  [-21, 5.6, 3, 7],
  [-12, 6.2, 5, 6.6],
  [12, 6.2, 5.2, 6.6],
  [24, 5.9, 3.8, 6.8],
  [HALF, 4.6, 1.6, 7.4],
];

function ship(b: Builder): void {
  // Two bands: red below the water line, black above it, and a white edge.
  const bands: readonly (readonly [number, number, Paint])[] = [
    [0, 0.42, hullRed],
    [0.42, 0.92, hullBlack],
    [0.92, 1, white],
  ];
  const point = (i: number, share: number, side: number): P3 => {
    const [x, wide, keel, top] = STATIONS[i] ?? [0, 0, 0, 0];
    return [x, top * share, MID + side * (keel + (wide - keel) * Math.min(1, share * 1.6))];
  };
  for (let i = 0; i < STATIONS.length - 1; i++) {
    for (const [low, high, m] of bands) {
      b.quad([point(i, low, 1), point(i + 1, low, 1), point(i + 1, high, 1), point(i, high, 1)], m);
      b.quad(
        [point(i + 1, low, -1), point(i, low, -1), point(i, high, -1), point(i + 1, high, -1)],
        m,
      );
    }
    b.quad(
      [point(i, 0.94, 1), point(i + 1, 0.94, 1), point(i + 1, 0.94, -1), point(i, 0.94, -1)],
      deck,
    );
    b.quad([point(i, 0, -1), point(i + 1, 0, -1), point(i + 1, 0, 1), point(i, 0, 1)], hullRed);
  }
  const last = STATIONS.length - 1;
  b.quad([point(last, 0, 1), point(last, 0, -1), point(last, 1, -1), point(last, 1, 1)], hullBlack);
  // Hatches, with a derrick between them.
  for (const x of [-15, -4, 7]) {
    b.box([x - 4.6, x + 4.6], [6, 8], [MID - 4, MID + 4], cover);
  }
  for (const x of [-9.5, 1.5]) {
    b.box([x - 0.35, x + 0.35], [6, 16], [MID - 0.35, MID + 0.35], yellow);
    b.strut([x, 8, MID], [x + 5, 14.5, MID], 0.45, yellow);
  }
  // The house at the stern: cabins, the bridge, the funnel.
  const cabins: Grid = { bay: 2, share: 0.5, sill: 1, head: 0.7, fill: 'plain', depth: 0.1 };
  storeys(
    b,
    { x: [15, 27], z: [MID - 4.6, MID + 4.6], y: 6.2, floors: 2, floor: 2.7 },
    cabins,
    white,
  );
  ledge(b, { x: [15, 27], z: [MID - 4.6, MID + 4.6] }, 11.6, 0.25, 0.4, white);
  b.box([15.4, 21], [11.8, 14.6], [MID - 5.4, MID + 5.4], white);
  b.box([15.2, 21.2], [14.6, 14.9], [MID - 5.7, MID + 5.7], white);
  b.lathe(
    [24, MID],
    [
      [1.7, 11.8],
      [1.5, 17],
      [0, 17],
    ],
    18,
    yellow,
    0,
    10,
  );
  b.lathe(
    [24, MID],
    [
      [1.62, 15.4],
      [1.58, 16.4],
    ],
    18,
    dark,
    0,
    10,
  );
  b.box([17.8, 18.1], [14.9, 21], [MID - 0.15, MID + 0.15], white);
}

/** Windows that shine because somebody is on board: a hand in front of the walls of the house. */
function shipLights(b: Builder): void {
  for (const side of [1, -1]) {
    const f = frame(side > 0 ? 15 : 27, 6.2, MID + side * 4.72, side > 0 ? 0 : Math.PI);
    for (const v of [1, 3.7]) {
      for (let i = 0; i < 6; i++) {
        b.face(f, 0.5 + i * 2, 1.5 + i * 2, v, v + 1, 0, LAMP);
      }
    }
    const bridge = frame(side > 0 ? 15.4 : 21, 11.8, MID + side * 5.5, side > 0 ? 0 : Math.PI);
    b.face(bridge, 0.4, 5.2, 1.1, 2.2, 0, LAMP);
  }
  b.face(frame(15.3, 11.8, MID - 5, -Math.PI / 2), 0, 10, 1.1, 2.2, 0, LAMP);
}

// ---------- the harbour ----------

/** Beams that carry a ship on land, like a cradle. */
function slip(b: Builder): void {
  const [width, , depth] = MODELS.slip;
  for (const z of [-depth + 3, -3]) {
    b.box([-width / 2, width / 2], [0, 0.5], [z - 0.5, z + 0.5], P.steel);
  }
  for (let x = -26; x <= 26; x += 6.5) {
    b.box([x - 0.6, x + 0.6], [0.5, 3.2], [-depth + 3, -3], deck);
    for (const z of [-depth + 1, -1]) {
      b.strut([x, 0.3, z], [x, 4.3, z < -depth / 2 ? -depth + 2.4 : -2.4], 0.5, yellow);
    }
  }
}

/** A dry dock: walls around the ship, with steps on the inside. */
function dock(b: Builder): void {
  const [width, , depth] = MODELS.dock;
  const half = width / 2;
  const low = 2.6;
  b.box([-half, half], [0, 0.6], [-depth, 0], concrete);
  b.box([-half, half], [0.6, 4.6], [-depth, -depth + 1.6], concrete);
  b.box([-half, half], [0.6, low], [-1.4, 0], concrete);
  b.box([-half, -half + 1.4], [0.6, 4.6], [-depth + 1.6, -1.4], concrete);
  b.box([half - 1.4, half], [0.6, 4.6], [-depth + 1.6, -1.4], P.steel);
  b.box([-half, half], [low, low + 0.3], [-1.2, -0.9], yellow);
}

function shipFlag(b: Builder): void {
  b.box([-0.18, 0.18], [0, 9], [-0.45, -0.15], P.iron);
  for (const [angle, z] of [
    [0, -0.2],
    [Math.PI, -0.4],
  ] as const) {
    const s = angle === 0 ? 1 : -1;
    b.face(frame(0, 0, z, angle), s > 0 ? 0.2 : -2.45, s > 0 ? 2.45 : -0.2, 5.8, 8.8, 0, white);
  }
}

/** A crane on a gate that stands over the rails, with its arm over the water. */
function crane(b: Builder): void {
  for (const x of [-4, 4]) {
    for (const z of [-9.5, -2.5]) {
      b.strut([x, 0, z], [x * 0.55, 10, -6 + (z + 6) * 0.6], 0.9, yellow);
    }
  }
  b.box([-3.4, 3.4], [9.6, 10.8], [-9, -3], yellow);
  b.box([-2.4, 2.4], [10.8, 15], [-8.4, -4], yellow);
  b.face(frame(-2, 10.8, -3.98), 0.4, 3.6, 1.4, 3.4, 0, P.iron);
  for (const x of [-1.1, 1.1]) {
    b.strut([x, 13, -5], [x * 0.3, 29, -0.8], 0.55, yellow);
  }
  b.strut([0, 15, -7.6], [0, 22.5, -5], 0.5, yellow);
  b.strut([0, 22.5, -5], [0, 29, -0.8], 0.45, P.iron);
  b.box([-0.12, 0.12], [14, 29], [-0.9, -0.7], P.iron);
  b.box([-0.8, 0.8], [12.6, 14], [-1.5, -0.1], P.iron);
}

function granary(b: Builder): void {
  const depth = MODELS.granary[2];
  const windows: Grid = {
    bay: 3.1,
    share: 0.42,
    sill: 1,
    head: 0.7,
    arch: 'segment',
    fill: 'grid',
  };
  const long = { x: [-37, 21] as P2, z: [-depth + 0.6, -0.8] as P2 };
  storeys(b, { ...long, y: 0, floors: 1, floor: 5 }, { ...windows, bay: 4.4, share: 0.6 }, stone);
  storeys(b, { ...long, y: 5, floors: 6, floor: 3.6 }, windows, brick);
  ledge(b, long, 5, 0.4, 0.25, stone);
  ledge(b, long, 26.6, 0.6, 0.5, stone);
  const mid = (long.z[0] + long.z[1]) / 2;
  b.sweep(
    [long.x[0] - 0.4, long.x[1]],
    [
      [long.z[1] + 0.4, 27.2],
      [mid, 34],
      [long.z[0] - 0.4, 27.2],
    ],
    [P.tileDark],
    brick,
  );
  // The tower at its end, with a clockless crown of its own.
  const tower = { x: [21, 36] as P2, z: [-depth + 3, -4] as P2 };
  storeys(b, { ...tower, y: 0, floors: 1, floor: 5 }, { ...windows, bay: 5, share: 0.5 }, stone);
  storeys(b, { ...tower, y: 5, floors: 8, floor: 3.8 }, { ...windows, bay: 3.7 }, brick);
  ledge(b, tower, 35.4, 0.8, 0.7, stone);
  const top = { x: [23, 34] as P2, z: [-depth + 5, -6] as P2 };
  storeys(b, { ...top, y: 36.2, floors: 1, floor: 4.6 }, { ...windows, arch: 'round' }, brick);
  b.lathe(
    [28.5, -depth / 2 + 0.5],
    [
      [8.6, 40.8],
      [4, 43.6],
      [0.3, 46.8],
    ],
    4,
    P.copper,
    Math.PI / 4,
    4,
  );
  // The dark board on which the ships are announced.
  const f = frame(0, 0, -0.8);
  const [x0, x1] = BOARD.x;
  const [y0, y1] = BOARD.y;
  b.block(f, [x0 - 1, x1 + 1], [y0 - 0.6, y1 + 0.6], [0, 0.45], dark);
}

/** A line on the board: a dark plate with a bar of light, like those in old stations. */
function bootSign(b: Builder): void {
  const [width, height] = MODELS.bootSign;
  const f = frame(0, 0, -0.05);
  b.block(f, [-width / 2, width / 2], [0, height], [-0.5, 0], LAMP);
}

function harborSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.harborSite;
  const half = width / 2;
  const back = -50;
  const level = PLINTH - WATER;
  b.box([-half, half], [0, PLINTH], [-depth, back], quay);
  // The basin: a wall on three sides, and the water in it.
  b.box([-half, half], [0, PLINTH], [-1.6, 0], wall, quay);
  for (const s of [-1, 1]) {
    b.box(s < 0 ? [-half, -half + 2] : [half - 2, half], [0, PLINTH], [back, -1.6], wall, quay);
  }
  b.box([-half + 2, half - 2], [0, level], [back, -1.6], water);
  // Bollards, the rails of the cranes, and boxes that wait for a ship.
  for (let i = 0; i < 9; i++) {
    const x = -32 + i * 8;
    b.lathe(
      [x, back - 1],
      [
        [0.55, PLINTH],
        [0.4, PLINTH + 1],
        [0.7, PLINTH + 1.3],
        [0, PLINTH + 1.4],
      ],
      10,
      P.iron,
    );
  }
  for (const z of [-51.6, -78.4]) {
    b.box([-half + 1, half - 1], [PLINTH, PLINTH + 0.15], [z - 0.12, z + 0.12], P.steel);
  }
  const colors = ['#8c3b2b', '#2f5d73', '#4c6a45', '#b08a3a'].map((c) => paint(Surface.Seam, c));
  for (let i = 0; i < 9; i++) {
    const x = -34 + i * 8.4;
    const m = colors[Math.floor(r() * colors.length)] ?? cover;
    b.box([x - 3, x + 3], [PLINTH, PLINTH + 2.6], [-128.6, -126.2], m);
    if (r() < 0.45) {
      b.box([x - 3, x + 3], [PLINTH + 2.6, PLINTH + 5.2], [-128.6, -126.2], colors[i % 4] ?? cover);
    }
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  harborSite: { build: harborSite },
  granary: { build: granary },
  crane: { build: crane },
  ship: { build: ship },
  shipLights: { build: shipLights },
  shipFlag: { build: shipFlag },
  slip: { build: slip },
  dock: { build: dock },
  bootSign: { build: bootSign },
  harborShed: {
    build: (b) => {
      b.box([-2.8, 2.8], [0, 3.8], [-5.8, -0.2], brick, P.roofing);
    },
  },
};
