import { PLINTH } from '../../layout/landmark';
import { CELLS, MODELS, SCALE, SPHERE } from '../../layout/tv-tower';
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
import { ball, P, type LandmarkBuild } from './parts';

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
/** For what shines in the color of a share: a bright surface would wash it out. */
const lamp = paint(Surface.Paint, '#2a2622');

const MID = -MODELS.tvTower[2] / 2;

/** A point around an axis, with the angle 0 in front. */
const around = (z: number, r: number, a: number, y: number): P3 => [
  Math.sin(a) * r,
  y,
  z + Math.cos(a) * r,
];

/** Two triangles that share their first edge, seen from above. */
function fold(b: Builder, top: P3, tip: P3, left: P3, right: P3, m: Paint): void {
  b.quad([top, left, tip, tip], m);
  b.quad([top, tip, right, right], m);
}

function tvTower(b: Builder): void {
  const at: P2 = [0, MID];
  const turn = (profile: readonly P2[], segments: number, m: Paint, coarse = 16): void => {
    b.lathe(at, profile, segments, m, 0, coarse);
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
      [3.1, 119.5],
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
      return around(MID, (radius + 0.05) * Math.cos(up), a, y + (radius + 0.05) * Math.sin(up));
    };
    for (let k = 0; k < n; k++) {
      b.strut(point(k), point(k + 1), 0.22, seam);
    }
  }
  // Rings above it, then the antenna with its red and white bands.
  for (const [r, low, high] of [
    [4, 142, 145],
    [5, 145, 146.2],
    [3.2, 146.2, 152],
    [4, 152, 153],
    [2.6, 153, 160],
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
    const r = 2 - i * 0.19;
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
  b.box([-0.22, 0.22], [216, 221], [MID - 0.22, MID + 0.22], white);
  // The pavilion: a glass wall under folded roofs whose tips reach far out.
  turn(
    [
      [19, 0],
      [19, 4.2],
    ],
    36,
    paint(Surface.Pane, '#4d5c66'),
    24,
  );
  const folds = 12;
  for (let i = 0; i < folds; i++) {
    const a = (i * 2 * Math.PI) / folds;
    const half = Math.PI / folds;
    const tip = around(MID, 28, a, 7.4);
    const [left, right] = [around(MID, 21, a - half, 3.6), around(MID, 21, a + half, 3.6)];
    const top = around(MID, 5.5, a, 8.6);
    const [inLeft, inRight] = [around(MID, 5.5, a - half, 5.6), around(MID, 5.5, a + half, 5.6)];
    b.quad([top, inLeft, left, tip], pale);
    b.quad([top, tip, right, inRight], pale);
    // Seen from below, and the edge in front.
    const low = around(MID, 27.6, a, 6.7);
    fold(b, around(MID, 19, a, 5), low, right, left, concrete);
    b.quad([left, low, tip, tip], concrete);
    b.quad([low, right, tip, tip], concrete);
  }
}

/** The bands of windows around the sphere: the café that turns, and the deck to look out from. */
function sphereGlow(b: Builder): void {
  const { y, radius, glow } = SPHERE;
  const reach = (h: number): number => Math.sqrt(Math.max(0, radius ** 2 - (h - y) ** 2)) + 0.22;
  for (const [low, high] of [
    [126, 129.4],
    [131.2, 135.4],
  ] as const) {
    const steps = 4;
    b.lathe(
      [0, -13],
      Array.from({ length: steps + 1 }, (_, i): P2 => {
        const h = low + ((high - low) * i) / steps;
        return [reach(h), h - glow];
      }),
      64,
      lamp,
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

const slab =
  (
    [wide, high]: readonly [number, number, number],
    m: Paint,
    front = -0.02,
  ): LandmarkBuild['build'] =>
  (b) => {
    const f = frame(0, 0, front);
    b.face(f, -wide / 2, wide / 2, 0, high, 0, m);
  };

/** A flat ring or disk that looks to the front. */
function ring(b: Builder, [cx, cy]: P2, [r0, r1]: P2, z: number, m: Paint): void {
  const n = b.detailed ? 40 : 16;
  const at = (r: number, k: number): P3 => {
    const a = (2 * Math.PI * k) / n;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, z];
  };
  for (let k = 0; k < n; k++) {
    b.quad([at(r0, k), at(r1, k), at(r1, k + 1), at(r0, k + 1)], m);
  }
}

/** A fan in a round case, as large ones for tunnels are. */
function fan(b: Builder): void {
  const mid: P2 = [0, 5.8];
  const n = b.detailed ? 32 : 14;
  const at = (r: number, k: number, z: number): P3 => {
    const a = (2 * Math.PI * k) / n;
    return [Math.cos(a) * r, mid[1] + Math.sin(a) * r, z];
  };
  for (let k = 0; k < n; k++) {
    b.quad([at(4.8, k, -0.3), at(4.8, k, -4.5), at(4.8, k + 1, -4.5), at(4.8, k + 1, -0.3)], gray);
    b.quad([at(4.2, k + 1, -0.3), at(4.2, k + 1, -4), at(4.2, k, -4), at(4.2, k, -0.3)], seam);
  }
  ring(b, mid, [4.2, 4.8], -0.3, gray);
  ring(b, mid, [0, 4.3], -4, dark);
  const blades = 7;
  for (let i = 0; i < blades; i++) {
    const a = (i * 2 * Math.PI) / blades;
    const point = (r: number, turn: number, z: number): P3 => [
      Math.cos(a + turn) * r,
      mid[1] + Math.sin(a + turn) * r,
      z,
    ];
    b.quad(
      [point(0.8, -0.3, -2.4), point(4, -0.16, -2.6), point(4, 0.34, -1.6), point(0.8, 0.5, -1.6)],
      steel,
    );
  }
  ring(b, mid, [0, 1], -1.4, red);
  for (const x of [-3, 3]) {
    b.box([x - 0.5, x + 0.5], [0, 2.4], [-4, -0.8], P.iron);
  }
  b.box([-4.6, 4.6], [0, 0.4], [-4.6, -0.3], concrete);
}

const breeze = (b: Builder): void => {
  ring(b, [0, 5], [4.15, 4.9], -0.2, lamp);
};

/** One of the gray cabinets that stand on every sidewalk. */
function cabinet(b: Builder): void {
  b.box([-2.3, 2.3], [0, 0.6], [-2.8, -0.2], concrete);
  b.box([-2.2, 2.2], [0.6, 5.6], [-2.7, -0.3], gray);
  b.box([-2.4, 2.4], [5.6, 5.95], [-2.9, -0.15], concrete);
  const f = frame(0, 0, -0.3);
  b.face(f, -0.85, 0.85, 1.3, 5.3, 0.04, dark);
  for (const u of [-1.6, 1.6]) {
    b.block(f, [u - 0.1, u + 0.1], [2.6, 3.6], [0, 0.12], P.iron);
  }
}

// ---------- power ----------

function battery(b: Builder): void {
  const at: P2 = [0, -6];
  const top = 1.5 + CELLS * 1.2;
  const turn = (profile: readonly P2[], m: Paint): void => {
    b.lathe(at, profile, 40, m, 0, 16);
  };
  turn(
    [
      [5.7, 0],
      [5.7, 1.5],
      [0, 1.5],
    ],
    P.steel,
  );
  turn(
    [
      [4.2, 1.5],
      [4.2, top],
    ],
    dark,
  );
  turn(
    [
      [5.7, top],
      [5.7, top + 1.2],
      [0, top + 1.2],
    ],
    P.steel,
  );
  turn(
    [
      [2, top + 1.2],
      [2, 15.9],
      [0, 15.9],
    ],
    steel,
  );
  for (let i = 0; i < 4; i++) {
    const a = ((i + 0.5) * Math.PI) / 2;
    b.strut(around(at[1], 5.4, a, 1), around(at[1], 5.4, a, top + 0.4), 0.45, P.steel);
  }
}

function batteryCell(b: Builder): void {
  b.lathe(
    [0, -5],
    [
      [4.2, 0],
      [4.9, 0.1],
      [4.9, 0.85],
      [4.2, 0.95],
    ],
    40,
    lamp,
    0,
    16,
  );
}

/** A post for charging, as for cars. */
function charger(b: Builder): void {
  b.box([-1.4, 1.4], [0, 0.4], [-2.3, -0.1], concrete);
  b.box([-1.1, 1.1], [0.4, 5.9], [-1.9, -0.2], white, P.steel);
  const f = frame(0, 0, -0.2);
  b.face(f, -0.8, 0.8, 2.7, 5.3, 0.04, dark);
  ring(b, [0, 1.6], [0, 0.45], -0.12, P.steel);
}

const cable = (b: Builder): void => {
  b.box([-0.4, 0.4], [0.1, 0.6], [-9.9, -0.1], lamp);
};

// ---------- the ground ----------

function tvSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.tvSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], paint(Surface.Slabs, '#a7a196'));
  // Lawns left and right of the pavilion, and trees along the edge.
  for (const s of [-1, 1]) {
    const x: P2 = s < 0 ? [-half + 1.5, -31] : [31, half - 1.5];
    b.box(x, [PLINTH, PLINTH + 0.12], [-depth + 2, -101], P.lawn);
    for (let i = 0; i < 4; i++) {
      tree(b, r, s * 44, -110 - i * 14, 9 + r() * 2.5, PLINTH);
    }
  }
  // The line that takes the power from the chargers to the batteries.
  b.box([-46, 47], [PLINTH, PLINTH + 0.5], [-22.2, -21.2], P.steel);
}

function shed(b: Builder): void {
  b.box([-2.8, 2.8], [0, 3.6], [-5.8, -0.2], concrete, P.zinc);
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  tvSite: { build: tvSite },
  tvTower: { build: tvTower },
  sphereGlow: { build: sphereGlow },
  thermometer: { build: thermometer },
  mercury: { build: slab(MODELS.mercury, lamp) },
  bulb: {
    build: (b) => {
      ring(b, [0, 1.2], [0, 1.2], -0.02, lamp);
    },
  },
  limit: { build: slab(MODELS.limit, red) },
  fan: { build: fan },
  breeze: { build: breeze },
  cabinet: { build: cabinet },
  cabinetBar: { build: slab(MODELS.cabinetBar, lamp) },
  battery: { build: battery },
  batteryCell: { build: batteryCell },
  charger: { build: charger },
  chargerLight: { build: slab(MODELS.chargerLight, lamp) },
  cable: { build: cable },
  tvShed: { build: shed },
};
