import { PLINTH } from '../../layout/landmark';
import {
  BOARD,
  CLOCK_Y,
  DRUM,
  FLATS,
  MODELS,
  USER_WINDOWS,
  USER_WINDOWS_Y,
} from '../../layout/rotes-rathaus';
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
  balustrade,
  ball,
  LAMP,
  ledge,
  onCircle,
  P,
  ring,
  slab,
  storeys,
  wallsOf,
  type Grid,
  type LandmarkBuild,
} from './parts';

// The Rotes Rathaus with its tower, the World Clock and the advertising columns, and the houses around them. Which
// model means what is decided in layout/rotes-rathaus.ts, which also has their sizes. In meters: x from the middle, the
// front at z = 0.

const red = paint(Surface.Brick, '#9c4330');
const redDark = paint(Surface.Brick, '#7f3527');
const terracotta = paint(Surface.Plaster, '#b0563c');
const granite = paint(Surface.Rustic, '#8a7f74');
const paving = paint(Surface.Slabs, '#a8a093');
const pavingLight = paint(Surface.Slabs, '#b8b0a1');
const pavingDark = paint(Surface.Slabs, '#8f887d');
const kerb = paint(Surface.Stone, '#77716a');
const concrete = paint(Surface.Plaster, '#c6c1b4');
const joint = paint(Surface.Plaster, '#8f8a80');
const accent = paint(Surface.Plaster, '#c98f4e');
const white = paint(Surface.Paint, '#ece9e0');
const aluminum = paint(Surface.Metal, '#8d9296');
const dark = paint(Surface.Paint, '#1c1d1f');
const soot = paint(Surface.Firewall, '#3a332f');
const char = paint(Surface.Wood, '#241f1c');
const snow = paint(Surface.Plaster, '#eef4f8');
const shutter = paint(Surface.Seam, '#7d7f7c');
const cream = paint(Surface.Plaster, '#dccfae');
const wood = paint(Surface.Wood, '#7a5637');
const smokeGray = paint(Surface.Paint, '#4b4744');

// ---------- the town hall ----------

const ARCHED: Grid = {
  bay: 4,
  share: 0.52,
  sill: 1,
  head: 0.9,
  fill: 'grid',
  arch: 'round',
  depth: 0.4,
  columns: 2,
  rows: 3,
  pier: { width: 0.7, out: 0.28, paint: redDark },
};

function rathaus(b: Builder): void {
  const [width, height, depth] = MODELS.rathaus;
  const half = width / 2 - 0.6;
  const block = { x: [-half, half], z: [-depth + 0.6, -0.6] } as const;
  storeys(b, { ...block, y: 0, floors: 1, floor: 5 }, { ...ARCHED, head: 0.6 }, granite);
  ledge(b, block, 5, 0.5, 0.35, terracotta);
  storeys(b, { ...block, y: 5.5, floors: 3, floor: 5.8 }, ARCHED, red);
  // The balcony with the reliefs of the city's history runs around the house below the second floor.
  for (const [f, w] of wallsOf(block, 5.5)) {
    b.block(f, [0, w], [5.3, 6.2], [0, 0.45], terracotta);
    b.block(f, [0, w], [17.4, 18.6], [0, 0.3], terracotta);
    for (let u = 1; u < w; u += 2) {
      b.block(f, [u - 0.35, u + 0.35], [18.6, 19.2], [0, 0.42], red);
    }
  }
  ledge(b, block, 24.7, 0.5, 0.55, terracotta, P.zinc);
  balustrade(b, block, 25.2, terracotta);
  // Corner houses, a little higher.
  for (const x of [-1, 1]) {
    for (const z of [-3.6, -depth + 3.6]) {
      const at = x * (half - 3);
      b.box([at - 3.2, at + 3.2], [24, height], [z - 3.2, z + 3.2], red, P.zinc);
    }
  }
  // Roofs between the three yards.
  for (const x of [-24, 0, 24]) {
    b.box([x - 8, x + 8], [25.2, 25.4], [-depth + 10, -10], dark);
    b.box([x - 8.6, x + 8.6], [25.2, 26.1], [-10, -9.4], P.zinc);
    b.box([x - 8.6, x + 8.6], [25.2, 26.1], [-depth + 9.4, -depth + 10], P.zinc);
  }
}

function dial(b: Builder, f: ReturnType<typeof frame>, middle: number, out: number): void {
  const r = MODELS.towerClock[1] / 2;
  const n = b.detailed ? 32 : 14;
  const at = (k: number, radius: number): P2 => {
    const a = (2 * Math.PI * k) / n;
    return [middle + Math.sin(a) * radius, CLOCK_Y + r + Math.cos(a) * radius];
  };
  const rim = Array.from({ length: n + 1 }, (_, k) => at(k, r));
  b.trim(f, rim, 0.5, [0, out + 0.2], terracotta);
  // Marks for the hours, and ten past ten, as on every clock that wants to look good.
  for (let k = 0; k < 12; k++) {
    const a = (Math.PI * k) / 6;
    const [u, v] = [middle + Math.sin(a) * r * 0.82, CLOCK_Y + r + Math.cos(a) * r * 0.82];
    b.block(f, [u - 0.2, u + 0.2], [v - 0.2, v + 0.2], [out, out + 0.1], dark);
  }
  const hand = (a: number, long: number, thick: number): void => {
    const p = (q: number): P3 => {
      const u = middle + Math.sin(a) * q;
      const d = out + 0.15;
      return [f.x + f.nz * u + f.nx * d, CLOCK_Y + r + Math.cos(a) * q, f.z - f.nx * u + f.nz * d];
    };
    b.strut(p(-0.4), p(long), thick, dark);
  };
  hand(-Math.PI / 3.1, r * 0.5, 0.5);
  hand(Math.PI / 3, r * 0.75, 0.44);
}

function tower(b: Builder): void {
  const [width, height, depth] = MODELS.rathausTower;
  const half = width / 2 - 0.6;
  const shaft = { x: [-half, half], z: [-depth + 0.6, -0.6] } as const;
  const walls = wallsOf(shaft, 0);
  walls.forEach(([f, w], side) => {
    // The portal in front; the other sides are in the house.
    b.wall(
      f,
      [0, w],
      [0, 12],
      side === 0
        ? [
            {
              u0: w / 2 - 3,
              u1: w / 2 + 3,
              v0: 0.3,
              v1: 9.5,
              arch: 'round',
              fill: 'door',
              depth: 1,
            },
          ]
        : [],
      granite,
    );
    // Two tall windows per stage.
    for (const [v0, v1] of [
      [12, 28],
      [28, 44],
    ] as const) {
      const windows = [-1, 1].map((s) => ({
        u0: w / 2 + s * 2.5 - 1.2,
        u1: w / 2 + s * 2.5 + 1.2,
        v0: v0 + 2.5,
        v1: v1 - 2.5,
        arch: 'round' as const,
        fill: 'grid' as const,
        depth: 0.5,
        columns: 2,
        rows: 6,
      }));
      b.wall(f, [0, w], [v0, v1], windows, red);
      b.block(f, [0, w], [v1 - 0.6, v1], [0, 0.35], terracotta);
    }
    b.wall(f, [0, w], [44, 57], [], red);
    const r = MODELS.towerClock[1] / 2;
    b.block(
      f,
      [w / 2 - r - 0.7, w / 2 + r + 0.7],
      [CLOCK_Y - 0.7, CLOCK_Y + 2 * r + 0.7],
      [0, 0.2],
      redDark,
    );
    // What the time server says shines in front; the others are plain.
    const n = 24;
    if (side > 0) {
      for (let k = 0; k < n; k++) {
        const p = (i: number): P3 => {
          const a = (-2 * Math.PI * i) / n;
          const u = w / 2 + Math.sin(a) * r;
          return [
            f.x + f.nz * u + f.nx * 0.25,
            CLOCK_Y + r + Math.cos(a) * r,
            f.z - f.nx * u + f.nz * 0.25,
          ];
        };
        const c: P3 = [
          f.x + (f.nz * w) / 2 + f.nx * 0.25,
          CLOCK_Y + r,
          f.z - (f.nx * w) / 2 + f.nz * 0.25,
        ];
        b.quad([c, p(k), p(k + 1), c], white);
      }
    }
    dial(b, f, w / 2, side === 0 ? 1.05 : 0.3);
    // Pilasters at the corners.
    for (const u of [0.8, w - 0.8]) {
      b.block(f, [u - 0.8, u + 0.8], [12, 57], [0, 0.4], redDark);
    }
  });
  ledge(b, shaft, 57, 0.9, 0.6, terracotta);
  // The open belfry: pillars, and between them the sky.
  b.box([-half + 1.2, half - 1.2], [57.9, 58.4], [-depth + 1.8, -1.8], P.zinc);
  for (const x of [-1, -0.33, 0.33, 1]) {
    for (const z of [-1, -0.33, 0.33, 1]) {
      if (Math.max(Math.abs(x), Math.abs(z)) === 1) {
        const [cx, cz] = [x * (half - 0.9), -depth / 2 + z * (half - 0.9)];
        b.box([cx - 0.8, cx + 0.8], [57.9, 66], [cz - 0.8, cz + 0.8], red);
      }
    }
  }
  b.box([-half + 0.2, half - 0.2], [66, 68], [-depth + 0.8, -0.8], red);
  ledge(b, shaft, 68, 0.7, 0.4, terracotta, P.zinc);
  balustrade(b, shaft, 68.7, terracotta);
  for (const x of [-half + 0.8, half - 0.8]) {
    for (const z of [-1.4, -depth + 1.4]) {
      b.box([x - 0.9, x + 0.9], [68.7, 72.6], [z - 0.9, z + 0.9], red, terracotta);
    }
  }
  b.box([-3, 3], [68.7, 73], [-depth / 2 - 3, -depth / 2 + 3], red, P.zinc);
  // The flag of Berlin: red, white, red.
  const z = -depth / 2;
  b.box([-0.22, 0.22], [73, height], [z - 0.22, z + 0.22], P.iron);
  for (const [angle, away] of [
    [0, z + 0.05],
    [Math.PI, z - 0.05],
  ] as const) {
    const flag = (v0: number, v1: number, m: Paint): void => {
      const [u0, u1] = angle === 0 ? [0.2, 8] : [-8, -0.2];
      b.face(frame(0, 0, away, angle), u0, u1, v0, v1, 0, m);
    };
    flag(78.6, 79.6, paint(Surface.Paint, '#c8202c'));
    flag(79.6, 82.6, white);
    flag(82.6, 83.6, paint(Surface.Paint, '#c8202c'));
  }
}

// ---------- the World Clock and what else is on the square ----------

function worldClock(b: Builder): void {
  const [, height, depth] = MODELS.worldClock;
  const at: P2 = [0, -depth / 2];
  const { radius, y, panels } = DRUM;
  const top = y + MODELS.timerPanel[1];
  const inner = radius - 0.3;
  // The mosaic in the ground is a compass rose.
  b.lathe(
    at,
    [
      [12.8, 0],
      [12.8, 0.35],
      [0, 0.35],
    ],
    40,
    pavingLight,
    0,
    20,
  );
  for (let k = 0; k < 8; k++) {
    const a = (Math.PI * k) / 4;
    const long = k % 2 === 0 ? 12 : 8;
    b.quad(
      [
        onCircle(at[1], 1.5, a - 0.5, 0.42),
        onCircle(at[1], 1.5, a + 0.5, 0.42),
        onCircle(at[1], long, a, 0.42),
        onCircle(at[1], long, a, 0.42),
      ],
      k % 2 === 0 ? terracotta : pavingDark,
    );
  }
  b.lathe(
    at,
    [
      [1.5, 0.3],
      [1.1, 1.2],
      [1.1, y - 0.6],
      [3.4, y - 0.1],
    ],
    20,
    aluminum,
    0,
    10,
  );
  b.lathe(
    at,
    [
      [3, y - 0.12],
      [inner + 0.5, y - 0.12],
      [inner + 0.5, y],
    ],
    panels,
    aluminum,
    0,
    24,
  );
  b.lathe(
    at,
    [
      [inner, y],
      [inner, top],
    ],
    panels,
    dark,
    Math.PI / panels,
    24,
  );
  b.lathe(
    at,
    [
      [inner + 0.5, top],
      [inner + 0.5, top + 0.35],
      [1, top + 0.9],
    ],
    panels,
    aluminum,
    0,
    24,
  );
  for (let k = 0; k < panels; k++) {
    const a = ((k + 0.5) * 2 * Math.PI) / panels;
    b.strut(
      onCircle(at[1], inner + 0.15, a, y),
      onCircle(at[1], inner + 0.15, a, top),
      0.22,
      aluminum,
    );
  }
  // The planets on their rings.
  const sun = height - 3.4;
  b.strut([0, top + 0.6, at[1]], [0, sun, at[1]], 0.3, P.steel);
  ball(b, [0, sun, at[1]], 1.1, paint(Surface.Metal, '#c9a24a'));
  for (const [i, r] of [2.6, 4, 5.6, 7.2].entries()) {
    const lean = 0.22 * (i % 2 === 0 ? 1 : -1);
    const point = (a: number): P3 => [
      Math.sin(a) * r,
      sun + Math.sin(a) * r * lean,
      at[1] + Math.cos(a) * r,
    ];
    const n = 36;
    for (let k = 0; k < n; k++) {
      b.strut(point((2 * Math.PI * k) / n), point((2 * Math.PI * (k + 1)) / n), 0.12, P.steel);
    }
    ball(b, point(0.9 + i * 1.9), 0.45 + 0.12 * i, i % 2 === 0 ? aluminum : terracotta);
  }
}

function timerPanel(b: Builder): void {
  const [wide, high, deep] = MODELS.timerPanel;
  const half = wide / 2 - 0.08;
  b.box([-half, half], [0.05, high - 0.05], [-deep, -0.05], white);
  if (b.detailed) {
    const f = frame(0, 0, -0.05);
    for (const [v, long] of [
      [3.1, 0.8],
      [2.4, 0.55],
      [1.9, 0.62],
      [1.4, 0.4],
    ] as const) {
      b.block(
        f,
        [-half + 0.25, -half + 0.25 + long * 2 * (half - 0.25)],
        [v, v + 0.24],
        [0, 0.03],
        dark,
      );
    }
  }
}

function posterColumn(b: Builder): void {
  const [, height, depth] = MODELS.posterColumn;
  const at: P2 = [0, -depth / 2];
  b.lathe(
    at,
    [
      [1.5, 0],
      [1.5, 0.7],
      [1.3, 0.9],
      [1.3, 4.7],
      [1.55, 4.8],
      [1.55, 5.1],
    ],
    24,
    P.green,
    0,
    10,
  );
  b.lathe(
    at,
    [
      [1.55, 5.1],
      [1.1, 5.45],
      [0.35, 5.7],
      [0.12, height],
    ],
    24,
    P.copper,
    0,
    10,
  );
}

function posterBand(b: Builder): void {
  const [, height, depth] = MODELS.posterBand;
  b.lathe(
    [0, -depth / 2],
    [
      [1.42, 0],
      [1.42, height],
    ],
    24,
    white,
    0,
    10,
  );
  // Posters: lines of text and a picture each.
  for (let k = 0; k < (b.detailed ? 5 : 0); k++) {
    const a = (k * 2 * Math.PI) / 5;
    const [x, , z] = onCircle(-depth / 2, 1.4, a, 0);
    const f = frame(x, 0, z, a);
    b.block(f, [-0.5, 0.5], [1.7 - (k % 2) * 0.4, 2.9], [0, 0.06], dark);
    b.block(f, [-0.5, 0.35], [0.8, 0.95], [0, 0.06], dark);
    b.block(f, [-0.5, 0.15], [0.45, 0.6], [0, 0.06], dark);
  }
}

function startsBoard(b: Builder): void {
  const [width, height, depth] = MODELS.startsBoard;
  const half = width / 2;
  for (const x of [-half + 4, 0, half - 4]) {
    b.box([x - 0.7, x + 0.7], [0, 6], [-depth + 0.6, -0.8], P.steel);
    b.strut([x, 0.2, -depth + 0.2], [x, 9, -2], 0.5, P.steel);
  }
  b.box([-half, half], [5, height], [-2.4, -0.5], P.steel);
  b.box(
    [-BOARD.wide / 2 - 0.4, BOARD.wide / 2 + 0.4],
    [BOARD.y[0] - 0.4, BOARD.y[1] + 0.2],
    [-0.5, -0.1],
    dark,
  );
}

// ---------- houses ----------

const FLOOR = MODELS.flatsLight[1];
const PANELS: Grid = { bay: 2.5, share: 0.6, sill: 0.8, head: 0.45, fill: 'modern', depth: 0.18 };

/** A block of flats made of panels, as they stand around Alexanderplatz. */
const flats =
  (floors: number): LandmarkBuild['build'] =>
  (b) => {
    const [width, , depth] = MODELS.flatsLight;
    const half = width / 2;
    const block = { x: [-half, half], z: [-depth, 0] } as const;
    const top = floors * FLOOR;
    storeys(b, { ...block, y: 0, floors, floor: FLOOR }, PANELS, concrete);
    b.box([-half, half], [top - 0.2, top - 0.05], [-depth, 0], P.roofing);
    for (const [f, w] of wallsOf(block, 0)) {
      for (let k = 1; k <= floors; k++) {
        b.block(f, [0, w], [k * FLOOR - 0.14, k * FLOOR], [0, 0.05], k === floors ? P.zinc : joint);
      }
      for (let u = 0; u <= w; u += 2.5) {
        b.block(f, [Math.max(0, u - 0.05), Math.min(w, u + 0.05)], [0, top], [0, 0.04], joint);
      }
    }
    // A strip of color up the front, with the door.
    const front = frame(0, 0, 0);
    b.block(front, [-0.45, 0.45], [2.3, top - 0.14], [0, 0.07], accent);
    b.block(front, [-0.7, 0.7], [0, 2.2], [0, 0.08], P.shopFrame);
    b.block(front, [-1, 1], [2.2, 2.35], [0, 0.6], concrete);
  };

function flatsLight(b: Builder): void {
  const [width, , depth] = MODELS.flatsLight;
  const { bay, share, sill, head } = PANELS;
  for (const [f, w] of wallsOf({ x: [-width / 2, width / 2], z: [-depth, 0] }, 0)) {
    for (let i = 0; i < w / bay; i++) {
      const u = (i + 0.5) * bay;
      b.face(f, u - (share * bay) / 2, u + (share * bay) / 2, sill, FLOOR - head, 0.1, LAMP);
    }
  }
}

function iceCap(b: Builder, r: Random): void {
  const [width, height, depth] = MODELS.iceCap;
  const half = width / 2;
  b.box([-half - 0.25, half + 0.25], [-0.1, 0.55], [-depth - 0.25, 0.25], snow);
  for (let i = 0; i < 9; i++) {
    const [x, z] = [(r() - 0.5) * 7, -depth / 2 + (r() - 0.5) * 7];
    const s = 0.9 + r();
    b.lathe(
      [x, z],
      [
        [s, 0.5],
        [s * 0.7, 0.5 + (height - 0.5) * 0.7],
        [0, height],
      ],
      10,
      snow,
    );
  }
}

function burntHouse(b: Builder, r: Random): void {
  const [width, height, depth] = MODELS.burntHouse;
  const half = width / 2;
  const thick = 0.5;
  // Walls that end where they broke, with holes for windows. Nothing is behind them any more.
  const side = (f: ReturnType<typeof frame>, w: number): void => {
    const bays = 4;
    const bay = w / bays;
    for (let i = 0; i <= bays; i++) {
      const u = i * bay;
      const broken = 7.4 + r() * 2.4;
      const [u0, u1] = [Math.max(0, u - 0.6), Math.min(w, u + 0.6)];
      b.block(f, [u0, u1], [0, broken], [-thick, 0], soot);
    }
    for (const [v0, v1] of [
      [0, 1.3],
      [3.7, 5.1],
      [7, 7.5],
    ] as const) {
      b.block(f, [0, w], [v0, v1], [-thick, 0], soot);
    }
  };
  for (const [f, w] of wallsOf({ x: [-half, half], z: [-depth, 0] }, 0)) {
    side(f, w);
  }
  b.box([-half + 0.5, half - 0.5], [0, 0.5], [-depth + 0.5, -0.5], char);
  // What is left of the roof.
  for (let i = 0; i < 5; i++) {
    const x = -half + 1 + i * ((width - 2) / 4);
    const peak: P3 = [x + (r() - 0.5), height - 0.3 - r() * 1.4, -depth / 2];
    b.strut([x, 7.4, -0.4], peak, 0.45, char);
    if (i % 2 === 0) {
      b.strut([x, 7.4, -depth + 0.4], peak, 0.45, char);
    }
  }
  b.strut([-half + 1, height - 1.2, -depth / 2], [half - 2, height - 1.8, -depth / 2], 0.45, char);
}

function smoke(b: Builder, r: Random): void {
  const [, height, depth] = MODELS.smoke;
  for (let i = 0; i < 9; i++) {
    const share = i / 8;
    const radius = 1.1 + 1.3 * share + r() * 0.3;
    ball(
      b,
      [
        -1.4 + 2.8 * share + (r() - 0.5),
        1.2 + share * (height - 3.8),
        -depth / 2 + (r() - 0.5) * 1.6,
      ],
      radius,
      smokeGray,
    );
  }
}

/** Nobody works here now: the shutters are down. */
function closedHouse(b: Builder): void {
  const [width, , depth] = MODELS.closedHouse;
  const half = width / 2 - 0.3;
  const block = { x: [-half, half], z: [-depth + 0.3, -0.3] } as const;
  b.box(block.x, [0, 5.2], block.z, cream);
  for (const [f, w] of wallsOf(block, 0)) {
    for (const u of [w * 0.25, w * 0.75]) {
      b.block(f, [u - 1.1, u + 1.1], [1, 3.6], [0, 0.12], shutter);
      b.block(f, [u - 1.25, u + 1.25], [3.6, 3.95], [0, 0.25], P.zinc);
    }
  }
  b.block(frame(0, 0, -0.3), [-0.55, 0.55], [0, 2.4], [0, 0.1], wood);
  ledge(b, block, 5.2, 0.4, 0.3, P.zinc, P.roofing);
  b.box([1.6, 2.6], [5.6, MODELS.closedHouse[1]], [-depth + 1.4, -depth + 2.4], P.brick);
}

/** Somebody waits here for the first one to come: a booth with a bell on its roof. */
function porter(b: Builder): void {
  const [width, height, depth] = MODELS.porter;
  const half = width / 2 - 0.4;
  const block = { x: [-half, half], z: [-depth + 0.4, -0.4] } as const;
  b.box(block.x, [0, 1.3], block.z, P.green);
  storeys(
    b,
    { ...block, y: 1.3, floors: 1, floor: 2.7 },
    { bay: 1.9, share: 0.8, sill: 0.1, head: 0.3, fill: 'grid', columns: 2, rows: 2, depth: 0.1 },
    P.green,
  );
  ledge(b, block, 4, 0.4, 0.4, P.zinc);
  b.lathe(
    [1, -1.4],
    [
      [0.5, 4.4],
      [0.45, 4.8],
      [0.2, 5.1],
      [0, height],
    ],
    12,
    P.bronze,
  );
}

function userHouse(b: Builder): void {
  const [width, height, depth] = MODELS.userHouse;
  const half = width / 2 - 0.4;
  const [back, front] = [-depth + 0.6, -0.6];
  const block = { x: [-half, half], z: [back, front] } as const;
  const window = (x: number, y: number, high: number) => ({
    u0: x + half - 0.6,
    u1: x + half + 0.6,
    v0: y,
    v1: y + high,
    fill: 'box' as const,
    depth: 0.15,
  });
  b.wall(
    frame(-half, 0, front),
    [0, 2 * half],
    [0, 3],
    [window(-2.4, 1, 1.5), window(2.4, 1, 1.5)],
    cream,
  );
  b.wall(
    frame(-half, 0, front),
    [0, 2 * half],
    [3, 5.6],
    USER_WINDOWS.map((x) => window(x, USER_WINDOWS_Y, MODELS.userLight[1])),
    cream,
  );
  for (const [f, w] of wallsOf(block, 0).slice(1)) {
    b.wall(f, [0, w], [0, 5.6], [], cream);
  }
  b.block(frame(0, 0, front), [-0.75, 0.75], [0.3, 2.6], [0, 0.08], P.green);
  b.box([-1, 1], [0, 0.3], [front, -0.05], P.socle);
  b.sweep(
    [-half - 0.3, half + 0.3],
    [
      [front + 0.4, 5.4],
      [-depth / 2, height - 0.3],
      [back - 0.4, 5.4],
    ],
    [P.tile],
    cream,
  );
  b.box([1.6, 2.4], [6.5, height], [-depth / 2 - 1.4, -depth / 2 - 0.6], P.brick);
}

function clubhouse(b: Builder): void {
  const [width, height, depth] = MODELS.clubhouse;
  const half = width / 2 - 0.5;
  const block = { x: [-half, half], z: [-depth + 0.5, -2.4] } as const;
  b.box([-half, half], [0, 0.4], [-depth + 0.5, -0.4], P.socle);
  storeys(
    b,
    { ...block, y: 0.4, floors: 1, floor: 4.4 },
    {
      bay: 2.7,
      share: 0.5,
      sill: 0.4,
      head: 0.7,
      fill: 'grid',
      arch: 'round',
      columns: 2,
      rows: 3,
    },
    cream,
  );
  // A porch with columns, where members meet.
  for (let i = 0; i < 5; i++) {
    const x = -half + 0.5 + (i * (2 * half - 1)) / 4;
    b.lathe(
      [x, -0.9],
      [
        [0.32, 0.4],
        [0.26, 4.6],
        [0.4, 4.8],
      ],
      12,
      P.trim,
    );
  }
  ledge(b, { x: block.x, z: [-depth + 0.5, -0.6] }, 4.8, 0.7, 0.3, P.trim, P.zinc);
  b.box([-2.2, 2.2], [5.5, 6.6], [-depth + 1.6, -3.2], cream, P.copper);
  b.lathe(
    [0, -depth / 2 - 0.6],
    [
      [1.3, 6.6],
      [1.1, 7.6],
      [0.4, 8.5],
      [0, height],
    ],
    16,
    P.copper,
  );
}

/** A flag on a pole, in one color. */
const flag =
  ([wide, high]: readonly [number, number, number]): LandmarkBuild['build'] =>
  (b) => {
    const pole = -wide / 2 + 0.2;
    b.box([pole - 0.12, pole + 0.12], [0, high], [-0.37, -0.13], white);
    b.box([pole + 0.12, wide / 2], [high * 0.55, high * 0.97], [-0.3, -0.2], white);
  };

// ---------- the ground ----------

function townSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.townSite;
  const half = width / 2;
  const y = PLINTH;
  b.box([-half, half], [0, y], [-depth, 0], paving);
  // Gardens for the houses at the left, and grass where there is nothing else.
  for (const [x, z] of [
    [
      [-96, -63],
      [-158.5, -57],
    ],
    [
      [-96, -48],
      [-210, -160],
    ],
    [
      [48, 96],
      [-210, -160],
    ],
    [
      [24, 92],
      [-31, -5],
    ],
  ] as const) {
    b.box([x[0], x[1]], [y, y + 0.12], [z[0], z[1]], P.lawn);
    ledge(b, { x, z }, y, 0.06, 0.4, kerb);
  }
  // Around the burnt houses nothing grows any more.
  b.box([65, 96], [y, y + 0.1], [-101, -57], paint(Surface.Gravel, '#5a534c'));
  b.box([65, 96], [y, y + 0.1], [-158.5, -103], pavingDark);
  // The way to the town hall, and flower beds in front of the board.
  b.box([-6, 6], [y, y + 0.08], [-12, 0], pavingLight);
  for (let i = 0; i < 4; i++) {
    const x = 33 + i * 16.6;
    b.box(
      [x - 5, x + 5],
      [y + 0.12, y + 0.6],
      [-20, -14],
      paint(Surface.Grass, i % 2 === 0 ? '#a8435a' : '#c9a03c'),
    );
  }
  for (const [x, z] of [
    [54, -166],
    [68, -168],
    [83, -165],
    [90, -180],
    [60, -186],
    [76, -190],
    [55, -203],
    [90, -204],
    [71, -205],
    [26, -7],
    [90, -7],
    [-17, -7],
    [17, -7],
    [-17, -50],
    [17, -50],
  ] as const) {
    tree(b, r, x, z, 7.5 + r() * 3, y);
  }
  // Benches in the park and on the square.
  for (const x of [41, 58, 75]) {
    b.box([x - 1.6, x + 1.6], [y + 0.5, y + 0.7], [-11, -10], wood);
    b.box([x - 1.4, x - 1.1], [y, y + 0.5], [-10.9, -10.1], P.iron);
    b.box([x + 1.1, x + 1.4], [y, y + 0.5], [-10.9, -10.1], P.iron);
  }
}

const square =
  (m: Paint): LandmarkBuild['build'] =>
  (b) => {
    const [width, height, depth] = MODELS.squareLight;
    b.box([-width / 2, width / 2], [0, height], [-depth, 0], kerb, m);
  };

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  townSite: { build: townSite },
  rathaus: { build: rathaus },
  rathausTower: { build: tower },
  towerClock: {
    build: (b) => {
      const r = MODELS.towerClock[1] / 2;
      ring(b, [0, r], [0, r], -0.05, LAMP);
    },
  },
  squareLight: { build: square(pavingLight) },
  squareDark: { build: square(pavingDark) },
  flatsLow: { build: flats(FLATS[0][1]) },
  flatsHouse: { build: flats(FLATS[1][1]) },
  flatsTall: { build: flats(FLATS[2][1]) },
  flatsTower: { build: flats(FLATS[3][1]) },
  flatsLight: { build: flatsLight },
  iceCap: { build: iceCap },
  beacon: {
    build: (b) => {
      b.box([-0.12, 0.12], [0, 1.4], [-0.92, -0.68], LAMP);
      ball(b, [0, 1.8, -0.8], 0.76, LAMP);
    },
  },
  complaintFlag: { build: flag(MODELS.complaintFlag) },
  worldClock: { build: worldClock },
  timerPanel: { build: timerPanel },
  posterColumn: { build: posterColumn },
  posterBand: { build: posterBand },
  startsBoard: { build: startsBoard },
  boardBar: { build: slab(MODELS.boardBar) },
  boardLamp: {
    build: (b) => {
      ball(b, [0, 0.8, -0.6], 0.66, LAMP);
    },
  },
  burntHouse: { build: burntHouse },
  ember: { build: slab(MODELS.ember) },
  smoke: { build: smoke, made: 'steam' },
  closedHouse: { build: closedHouse },
  porter: { build: porter },
  userHouse: { build: userHouse },
  userLight: {
    build: (b) => {
      for (const x of USER_WINDOWS) {
        b.face(frame(x, 0, -0.05), -0.6, 0.6, 0, MODELS.userLight[1], 0, LAMP);
      }
    },
  },
  userDoor: { build: slab(MODELS.userDoor) },
  clubhouse: { build: clubhouse },
  clubFlag: { build: flag(MODELS.clubFlag) },
  townHut: {
    build: (b) => {
      b.box([-2.8, 2.8], [0, 3.8], [-5.8, -0.2], wood, P.zinc);
    },
  },
};
