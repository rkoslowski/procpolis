import { PLINTH } from '../../layout/landmark';
import { MODELS, SCALE, SPHERE } from '../../layout/tv-tower';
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
  disk,
  flatBlades,
  LAMP,
  onCircle,
  P,
  ring,
  slab,
  wallsOf,
  type LandmarkBuild,
} from './parts';

// The TV Tower at Alexanderplatz, with the folded roofs at its foot, and what measures the machine around it. Which
// model means what is decided in layout/tv-tower.ts, which also has their sizes. In meters: x from the middle, the
// front at z = 0.

const concrete = paint(Surface.Plaster, '#c4c2ba');
const pale = paint(Surface.Plaster, '#dad8d0');
const steel = paint(Surface.Metal, '#b4bcc0');
const seam = paint(Surface.Metal, '#8b959a');
const red = paint(Surface.Paint, '#b8281e');
const white = paint(Surface.Paint, '#ecebe6');
const dark = paint(Surface.Paint, '#1b1d1f');
const stone = paint(Surface.Stone, '#cfc3a6');
const green = paint(Surface.Metal, '#2f5145');
const gray = paint(Surface.Paint, '#8f9890');

const MID = -MODELS.tvTower[2] / 2;

/** Two triangles that share their first edge, seen from above. */
function fold(b: Builder, top: P3, tip: P3, left: P3, right: P3, m: Paint): void {
  b.quad([top, left, tip, tip], m);
  b.quad([top, tip, right, right], m);
}

/** How much larger the tower is than the numbers below, which are easier to read. */
const S = MODELS.tvTower[1] / 221;
/** The same for the pavilion at its foot. */
const F = MODELS.tvTower[0] / 57;

function tvTower(b: Builder): void {
  const at: P2 = [0, MID];
  const turn = (
    profile: readonly P2[],
    segments: number,
    m: Paint,
    coarse = 16,
    size = S,
  ): void => {
    b.lathe(
      at,
      profile.map(([r, y]): P2 => [r * size, y * size]),
      segments,
      m,
      0,
      coarse,
    );
  };
  // The shaft: it swings out at its foot.
  turn(
    [
      [9.4, 0],
      [7.2, 5],
      [5.8, 11],
      [5.1, 19],
      [4.6, 34],
      [3.9, 70],
      [3.1, 121],
    ],
    48,
    concrete,
  );
  // The sphere, clad in steel, and the ribs of its cladding.
  const { y, radius } = SPHERE;
  ball(b, [0, y, MID], radius, steel);
  for (let i = 0; b.detailed && i < 30; i++) {
    const a = (i * Math.PI) / 15;
    const n = 12;
    const point = (k: number): P3 => {
      const up = -1.25 + (2.5 * k) / n;
      return onCircle(MID, (radius + 0.05) * Math.cos(up), a, y + (radius + 0.05) * Math.sin(up));
    };
    for (let k = 0; k < n; k++) {
      b.strut(point(k), point(k + 1), 0.26, seam);
    }
  }
  // Rings above it, then the antenna with its red and white bands.
  for (const [r, low, high] of [
    [3.6, 138, 145],
    [4.6, 145, 146.2],
    [3, 146.2, 152],
    [3.6, 152, 153],
    [2.4, 153, 160],
  ] as const) {
    turn(
      [
        [r, low],
        [r, high],
        [0, high],
      ],
      28,
      pale,
      12,
    );
  }
  const bands = 9;
  for (let i = 0; i < bands; i++) {
    const low = 160 + (i * 56) / bands;
    const r = 1.8 - i * 0.17;
    turn(
      [
        [r, low],
        [r, low + 56 / bands],
        [0, low + 56 / bands],
      ],
      16,
      i % 2 === 0 ? red : white,
      8,
    );
  }
  b.box([-0.3, 0.3], [216 * S, 221 * S], [MID - 0.3, MID + 0.3], white);
  // The pavilion: a glass wall under folded roofs whose tips reach far out.
  turn(
    [
      [19, 0],
      [19, 4.2],
    ],
    36,
    paint(Surface.Pane, '#4d5c66'),
    24,
    F,
  );
  const folds = 12;
  const rim = (r: number, a: number, up: number): P3 => onCircle(MID, r * F, a, up * F);
  for (let i = 0; i < folds; i++) {
    const a = (i * 2 * Math.PI) / folds;
    const half = Math.PI / folds;
    const tip = rim(28, a, 7.4);
    const [left, right] = [rim(21, a - half, 3.6), rim(21, a + half, 3.6)];
    const top = rim(5.5, a, 8.6);
    const [inLeft, inRight] = [rim(5.5, a - half, 5.6), rim(5.5, a + half, 5.6)];
    b.quad([top, inLeft, left, tip], pale);
    b.quad([top, tip, right, inRight], pale);
    // Seen from below, and the edge in front.
    const low = rim(27.6, a, 6.7);
    fold(b, rim(19, a, 5), low, right, left, concrete);
    b.quad([left, low, tip, tip], concrete);
    b.quad([low, right, tip, tip], concrete);
  }
}

/** The bands of windows around the sphere: the café that turns, and the deck to look out from. */
function sphereGlow(b: Builder): void {
  const { y, radius, glow } = SPHERE;
  const reach = (h: number): number => Math.sqrt(Math.max(0, radius ** 2 - (h - y) ** 2)) + 0.3;
  for (const [low, high] of [
    [y - 6.6, y - 2.2],
    [y + 0.3, y + 5.8],
  ] as const) {
    const steps = 4;
    b.lathe(
      [0, -MODELS.sphereGlow[2] / 2],
      Array.from({ length: steps + 1 }, (_, i): P2 => {
        const h = low + ((high - low) * i) / steps;
        return [reach(h), h - glow];
      }),
      64,
      LAMP,
      0,
      24,
    );
  }
}

// ---------- what measures ----------

/** A weather column: a thermometer in an iron case with a small roof. */
function thermometer(b: Builder): void {
  b.box([-2.6, 2.6], [0, 0.9], [-3.6, -0.1], stone);
  b.box([-2, 2], [0.9, 15.6], [-3, -0.6], green);
  b.box([-2.4, 2.4], [15.6, 16.1], [-3.4, -0.3], green);
  b.sweep(
    [-2.4, 2.4],
    [
      [-0.3, 16.1],
      [-1.85, 17],
      [-3.4, 16.1],
    ],
    [P.copper],
    green,
  );
  const f = frame(0, 0, -0.6);
  b.face(f, -1.7, 1.7, 1.3, 15.5, 0.03, white);
  b.face(f, -0.72, 0.72, SCALE - 0.3, SCALE + 11.7, 0.06, paint(Surface.Paint, '#c9d0d2'));
  // A mark every ten degrees.
  for (let i = 0; b.detailed && i <= 10; i++) {
    const v = SCALE + i * 1.15;
    const long = i % 5 === 0 ? 1.6 : 1.2;
    b.face(f, 0.78, long, v - 0.05, v + 0.05, 0.06, dark);
    b.face(f, -long, -0.78, v - 0.05, v + 0.05, 0.06, dark);
  }
}

/** A low cooling unit: the square frame of a computer fan, as large as a house. */
function coolingUnit(b: Builder): void {
  const [wide, high, deep] = MODELS.coolingUnit;
  const [half, mid] = [wide / 2, -deep / 2];
  const hole = 6.1;
  const walls = { x: [-half + 0.5, half - 0.5], z: [-deep + 0.5, -0.5] } as const;
  // Louvers all around, between solid corners.
  for (const [f, w] of wallsOf(walls, 0)) {
    b.face(f, 0, w, 0, high - 0.6, 0, dark);
    for (let k = 0; k < 5; k++) {
      b.block(f, [1.4, w - 1.4], [0.7 + k * 0.62, 0.95 + k * 0.62], [0, 0.22], gray);
    }
    for (const u of [0.7, w - 0.7]) {
      b.block(f, [u - 0.7, u + 0.7], [0, high - 0.6], [0, 0.3], gray);
    }
  }
  // The top: a square with a round hole, and the shaft below it.
  const n = b.detailed ? 48 : 24;
  const at = (k: number): readonly [P2, P2] => {
    const a = (2 * Math.PI * k) / n;
    const [x, z] = [Math.cos(a), Math.sin(a)];
    const out = half / Math.max(Math.abs(x), Math.abs(z));
    return [
      [x * hole, mid + z * hole],
      [x * out, mid + z * out],
    ];
  };
  const [top, low] = [high - 0.1, high - 2.6];
  for (let k = 0; k < n; k++) {
    const [[ax, az], [bx, bz]] = at(k);
    const [[cx, cz], [dx, dz]] = at(k + 1);
    b.quad(
      [
        [cx, top, cz],
        [dx, top, dz],
        [bx, top, bz],
        [ax, top, az],
      ],
      gray,
    );
    b.quad(
      [
        [ax, low, az],
        [cx, low, cz],
        [cx, top, cz],
        [ax, top, az],
      ],
      seam,
    );
  }
  for (const [f, w] of wallsOf({ x: [-half, half], z: [-deep, 0] }, 0)) {
    b.face(f, 0, w, high - 0.7, top, 0, gray);
  }
  disk(b, [0, mid], [0, hole], low, dark);
}

/** Wide curved blades around a hub. One is red, or nobody would see how fast it turns. */
function fanBlades(b: Builder): void {
  const mid = -MODELS.fanBlades[2] / 2;
  const shape = { count: 9, hub: 1.7, radius: 5.4, wide: 0.52, bent: 0.75 };
  flatBlades(b, [0, mid], [0.1, 0.95], shape, [steel, red]);
  b.lathe(
    [0, mid],
    [
      [1.9, 0],
      [1.9, 1],
      [1.6, 1.2],
      [0, 1.2],
    ],
    24,
    dark,
    0,
    12,
  );
}

const fanRing = (b: Builder): void => {
  disk(b, [0, -MODELS.fanRing[2] / 2], [6.05, 6.7], 0.1, LAMP, 24);
};

// ---------- the ground ----------

function tvSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.tvSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], paint(Surface.Slabs, '#a7a196'));
  // Lawns at the back corners, with trees.
  for (const s of [-1, 1]) {
    const x: P2 = s < 0 ? [-half + 1.5, -30] : [30, half - 1.5];
    b.box(x, [PLINTH, PLINTH + 0.12], [-depth + 1.5, -122], P.lawn);
    for (let i = 0; i < 2; i++) {
      tree(b, r, s * (35 + i * 7), -128 - i * 2, 9 + r() * 2.5, PLINTH);
    }
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  tvSite: { build: tvSite },
  tvTower: { build: tvTower },
  sphereGlow: { build: sphereGlow },
  thermometer: { build: thermometer },
  mercury: { build: slab(MODELS.mercury) },
  bulb: {
    build: (b) => {
      ring(b, [0, 1.2], [0, 1.2], -0.02, LAMP);
    },
  },
  limit: { build: slab(MODELS.limit, red) },
  coolingUnit: { build: coolingUnit },
  fanBlades: { build: fanBlades },
  fanRing: { build: fanRing },
};
