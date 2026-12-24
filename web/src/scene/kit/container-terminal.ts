import { CARGO, MODELS } from '../../layout/container-terminal';
import { PLINTH } from '../../layout/landmark';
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
import { LAMP, P, type LandmarkBuild } from './parts';

// The container terminal: containers, parcels, a sandpit, and the yellow crane. Which model means what is decided in
// layout/container-terminal.ts, which also has their sizes. In meters: x from the middle, the front at z = 0.

const seam = (color: string): Paint => paint(Surface.Seam, color);
const blue = seam('#2f6486');
const green = seam('#4a7a58');
const ocher = seam('#c08a35');
const red = seam('#a5432f');
const cold = seam('#dfe3e2');
const steel = paint(Surface.Metal, '#8d979c');
const dark = paint(Surface.Paint, '#22272a');
const yellow = paint(Surface.Paint, '#d9a02b');
const line = paint(Surface.Paint, '#d8b33c');
const concrete = paint(Surface.Slabs, '#a7a39a');
const asphalt = paint(Surface.Gravel, '#6d6c69');
const wood = paint(Surface.Wood, '#9a7650');
const paleWood = paint(Surface.Wood, '#c2a06f');
const cardboard = paint(Surface.Paint, '#b98d5b');
const cardboardDark = paint(Surface.Paint, '#94703f');
const tape = paint(Surface.Paint, '#e0cfa4');
const sand = paint(Surface.Gravel, '#dcc48d');
const white = paint(Surface.Paint, '#ecebe5');

// ---------- containers ----------

const HALF = CARGO.long / 2;
const [BACK, FRONT]: P2 = [-CARGO.deep - 0.4, -0.4];
const LOW = 0.35;
const HIGH = CARGO.high;

/** The posts and beams along all edges, a little in front of the walls. */
function edges(b: Builder, m: Paint): void {
  const thick = 0.42;
  for (const x of [-HALF, HALF - thick]) {
    for (const z of [BACK, FRONT - thick]) {
      b.box([x, x + thick], [LOW, HIGH], [z - 0.04, z + thick + 0.04], m);
    }
  }
  for (const y of [LOW, HIGH - thick]) {
    for (const z of [BACK, FRONT - thick]) {
      b.box([-HALF, HALF], [y, y + thick], [z - 0.05, z + thick + 0.05], m);
    }
  }
  // The feet at its corners.
  for (const x of [-HALF, HALF - 1]) {
    for (const z of [BACK, FRONT - 1]) {
      b.box([x, x + 1], [0, LOW], [z, z + 1], dark);
    }
  }
}

/** A wall of corrugated steel, so also seen as steel from far away. */
function corrugated(b: Builder, m: Paint, z: number, turned: boolean): void {
  const f = frame(turned ? HALF : -HALF, 0, z, turned ? Math.PI : 0);
  b.face(f, 0, CARGO.long, LOW, HIGH, 0, m);
  for (let u = 1.2; b.detailed && u < CARGO.long - 1; u += 1.2) {
    b.block(f, [u, u + 0.6], [LOW + 0.5, HIGH - 0.5], [0, 0.12], m);
  }
}

const cargo =
  (m: Paint): LandmarkBuild['build'] =>
  (b) => {
    corrugated(b, m, FRONT - 0.15, false);
    corrugated(b, m, BACK + 0.15, true);
    // The end without doors, the roof and the floor.
    b.box([HALF - 0.3, HALF], [LOW, HIGH], [BACK, FRONT], m);
    b.box([-HALF, HALF], [HIGH - 0.2, HIGH], [BACK, FRONT], m);
    b.box([-HALF, HALF], [LOW, LOW + 0.2], [BACK, FRONT], dark);
    edges(b, m);
  };

/** The same with one long side folded away, and a workshop in it. */
const cargoOpen =
  (m: Paint): LandmarkBuild['build'] =>
  (b) => {
    corrugated(b, m, BACK + 0.15, true);
    b.face(frame(-HALF, 0, BACK + 0.2), 0.3, CARGO.long - 0.3, LOW, HIGH - 0.3, 0, white);
    b.box([HALF - 0.3, HALF], [LOW, HIGH], [BACK, FRONT], m);
    b.box([-HALF, HALF], [HIGH - 0.2, HIGH], [BACK, FRONT], m);
    b.box([-HALF, HALF], [LOW, LOW + 0.25], [BACK, FRONT], dark, paleWood);
    edges(b, m);
    // The side, folded together at both ends.
    for (const x of [-HALF + 0.5, HALF - 2.9]) {
      for (let i = 0; i < 3; i++) {
        b.box([x + i * 0.8, x + i * 0.8 + 0.5], [LOW + 0.4, HIGH - 0.5], [FRONT - 0.5, FRONT], m);
      }
    }
    // A workbench, shelves with boxes, and a ladder.
    b.box([-9, 1], [1.9, 2.15], [BACK + 0.6, BACK + 2.6], wood);
    for (const x of [-8.6, 0.4]) {
      b.box([x - 0.15, x + 0.15], [0.6, 1.9], [BACK + 0.8, BACK + 2.4], P.steel);
    }
    b.box([-7.6, -5.6], [2.15, 3.2], [BACK + 1, BACK + 2.2], dark);
    b.box([-3, -1.4], [2.15, 2.8], [BACK + 1, BACK + 2.2], red);
    for (const y of [1.6, 3, 4.4]) {
      b.box([4, 11], [y, y + 0.15], [BACK + 0.5, BACK + 2], P.steel);
      for (let i = 0; i < 4; i++) {
        const [x, box] = [4.3 + i * 1.7, [cardboard, blue, ocher, green][(i + Math.round(y)) % 4]];
        b.box([x, x + 1.2], [y + 0.15, y + 1], [BACK + 0.6, BACK + 1.8], box ?? cardboard);
      }
    }
  };

/** The two doors at the end, with the bars that lock them. The end of the container is at x = 0.3. */
function shut(b: Builder): void {
  const mid = (BACK + FRONT) / 2;
  for (const [z0, z1] of [
    [BACK + 0.15, mid - 0.06],
    [mid + 0.06, FRONT - 0.15],
  ] as const) {
    b.box([-0.05, 0.3], [LOW + 0.2, HIGH - 0.2], [z0, z1], steel);
    for (const share of [0.3, 0.72]) {
      const z = z0 + (z1 - z0) * share;
      b.box([-0.25, -0.05], [LOW + 0.4, HIGH - 0.4], [z - 0.09, z + 0.09], white);
    }
  }
}

/** Where the container ends in a model that is deeper: both have the same middle. */
const endsIn = (deep: number): P2 => [-deep / 2 - CARGO.deep / 2, -deep / 2 + CARGO.deep / 2];

/** The same doors, wide open. The end of the container is at x = 1.3. */
function ajar(b: Builder): void {
  const [back, front] = endsIn(MODELS.cargoAjar[2]);
  for (const s of [-1, 1]) {
    const z = s < 0 ? back - 3.0 : front;
    b.box([1.0, 1.35], [LOW + 0.2, HIGH - 0.2], s < 0 ? [z, back] : [z, z + 3.0], steel);
    for (const away of [0.9, 2.1]) {
      const bar = s < 0 ? back - away : front + away;
      b.box([1.35, 1.5], [LOW + 0.4, HIGH - 0.4], [bar - 0.09, bar + 0.09], white);
    }
  }
}

/** The light that comes out: behind the doors, and on the ground before them. The end is at x = 4.4. */
function glow(b: Builder): void {
  const [back, front] = endsIn(MODELS.cargoGlow[2]);
  const mid = (back + front) / 2;
  b.face(frame(4.35, 0, back, -Math.PI / 2), 0.2, CARGO.deep - 0.2, LOW + 0.3, HIGH - 0.4, 0, LAMP);
  b.quad(
    [
      [4.3, 0.12, front - 0.2],
      [4.3, 0.12, back + 0.2],
      [-4.2, 0.12, mid - 5.6],
      [-4.2, 0.12, mid + 5.6],
    ],
    LAMP,
  );
}

/** A container that cools itself, as a whole computer has to. */
function cargoCold(b: Builder, r: Random): void {
  cargo(cold)(b, r);
  for (const x of [-9, 0, 9]) {
    b.box([x - 3.4, x + 3.4], [HIGH, HIGH + 2.4], [BACK + 0.8, FRONT - 0.8], steel);
    for (const dx of [-1.6, 1.6]) {
      b.lathe(
        [x + dx, (BACK + FRONT) / 2],
        [
          [1.35, HIGH + 2.4],
          [1.35, HIGH + 2.9],
          [1.1, HIGH + 2.9],
          [1.1, HIGH + 2.55],
          [0, HIGH + 2.55],
        ],
        16,
        dark,
        0,
        8,
      );
    }
  }
}

/** A generator with its cable. */
function cargoPower(b: Builder): void {
  b.box([-2.2, 3.2], [0.4, 4], [-4.6, -0.6], yellow, dark);
  b.box([-2.6, 3.4], [0, 0.4], [-4.9, -0.3], dark);
  for (let i = 0; b.detailed && i < 5; i++) {
    b.box([-1.6, 1], [1 + i * 0.5, 1.25 + i * 0.5], [-0.62, -0.5], dark);
  }
  b.box([1.9, 2.4], [4, 4.9], [-3, -2.5], steel);
  b.strut([-2.2, 1, -3], [-3.4, 0.4, -3], 0.4, dark);
}

// ---------- parcels ----------

const PARCEL = { x: [-6, 6] as P2, y: [1.2, 6.2] as P2, z: [-11, -1] as P2 };

function pallet(b: Builder): void {
  for (const z of [-11.4, -6.6, -1.6]) {
    b.box([-6.6, 6.6], [0, 0.8], [z, z + 1], wood);
  }
  for (let i = 0; i < 6; i++) {
    const x = -6.6 + i * 2.3;
    b.box([x, x + 1.7], [0.8, 1.2], [-11.7, -0.3], paleWood);
  }
}

/** What both parcels have: the box with a strip of tape around its middle, and a label. */
function cardboardBox(b: Builder, top: Paint | null): void {
  const [y0, y1] = PARCEL.y;
  if (top === null) {
    // Four walls, seen from both sides.
    const t = 0.25;
    b.box([PARCEL.x[0], PARCEL.x[0] + t], [y0, y1], PARCEL.z, cardboard);
    b.box([PARCEL.x[1] - t, PARCEL.x[1]], [y0, y1], PARCEL.z, cardboard);
    b.box(PARCEL.x, [y0, y1], [PARCEL.z[0], PARCEL.z[0] + t], cardboard);
    b.box(PARCEL.x, [y0, y1], [PARCEL.z[1] - t, PARCEL.z[1]], cardboard);
  } else {
    b.box(PARCEL.x, [y0, y1], PARCEL.z, cardboard, top);
    b.box([-0.9, 0.9], [y1, y1 + 0.06], PARCEL.z, tape);
  }
  b.box([-0.9, 0.9], [y1 - 1.6, y1], [-1, -0.94], tape);
  b.box([2.2, 5], [2.2, 4], [-1, -0.92], white);
  for (const y of [2.6, 3.1]) {
    b.box([2.6, 4.4], [y, y + 0.2], [-0.92, -0.9], dark);
  }
}

function appParcel(b: Builder): void {
  pallet(b);
  cardboardBox(b, cardboard);
}

function appParcelOpen(b: Builder): void {
  pallet(b);
  cardboardBox(b, null);
  const y = PARCEL.y[1];
  /** A flap that hangs outward from one edge, seen from both sides. */
  const flap = (p: P3, q: P3, out: P3): void => {
    const end = (c: P3): P3 => [c[0] + out[0], c[1] + out[1], c[2] + out[2]];
    b.quad([p, q, end(q), end(p)], cardboardDark);
    b.quad([q, p, end(p), end(q)], cardboardDark);
  };
  const [[x0, x1], [z0, z1]] = [PARCEL.x, PARCEL.z];
  flap([x0, y, z0], [x0, y, z1], [-2.6, 1.6, 0]);
  flap([x1, y, z1], [x1, y, z0], [2.6, 1.6, 0]);
  flap([x1, y, z0], [x0, y, z0], [0, 2.2, -0.6]);
  flap([x0, y, z1], [x1, y, z1], [0, -1.8, 0.7]);
}

function appParcelGlow(b: Builder): void {
  const y = PARCEL.y[1] - 0.5;
  const [[x0, x1], [z0, z1]] = [PARCEL.x, PARCEL.z];
  b.quad(
    [
      [x0 + 0.25, y, z1 - 0.25],
      [x1 - 0.25, y, z1 - 0.25],
      [x1 - 0.25, y, z0 + 0.25],
      [x0 + 0.25, y, z0 + 0.25],
    ],
    LAMP,
  );
}

// ---------- the sandpit ----------

function sandpit(b: Builder): void {
  const [wide, , deep] = MODELS.sandpit;
  const half = wide / 2 - 0.3;
  const [z0, z1]: P2 = [-deep + 0.3, -0.3];
  b.box([-half, half], [0, 0.7], [z0, z1], sand);
  // Beams around it, to sit on.
  for (const x of [-half, half - 1.2]) {
    b.box([x, x + 1.2], [0, 1.4], [z0, z1], paleWood);
  }
  for (const z of [z0, z1 - 1.2]) {
    b.box([-half, half], [0, 1.4], [z, z + 1.2], paleWood);
  }
  /** Something round on the sand, from its radius at each height. */
  const round = (x: number, z: number, profile: readonly P2[], m: Paint): void => {
    b.lathe([x, z], profile, 18, m, 0, 10);
  };
  const heap = (x: number, z: number, r: number, high: number): void => {
    round(
      x,
      z,
      [
        [r, 0.7],
        [r * 0.72, 0.7 + high * 0.4],
        [r * 0.35, 0.7 + high * 0.85],
        [0, 0.7 + high],
      ],
      sand,
    );
  };
  heap(-7, -14, 4, 2.4);
  heap(6, -16, 3, 1.5);
  // A castle with four towers, a bucket, and a spade.
  for (const [x, z] of [
    [3, -9],
    [8, -9],
    [3, -4.6],
    [8, -4.6],
  ] as const) {
    round(
      x,
      z,
      [
        [1.1, 0.7],
        [0.95, 3],
        [1.25, 3.1],
        [1.25, 3.6],
        [0, 3.6],
      ],
      sand,
    );
  }
  b.box([3, 8], [0.7, 2.2], [-9, -4.6], sand);
  round(
    -6,
    -6,
    [
      [1, 0.7],
      [1.5, 2.8],
      [1.6, 2.8],
      [1.3, 2.5],
      [0, 2.5],
    ],
    blue,
  );
  b.strut([-1.4, 0.8, -5], [-2.8, 4.2, -7.4], 0.4, red);
  b.box([-1.8, -0.6], [0.4, 1.2], [-5.4, -4.4], red);
}

// ---------- the stacks of images ----------

const CRATE_HALF = MODELS.crateBlue[0] / 2;
const CRATE_HIGH = MODELS.crateBlue[1] - 0.02;
const CRATE_WIDE = 2.9;

/** Four real containers side by side, with their doors at both ends. */
const crates =
  (m: Paint): LandmarkBuild['build'] =>
  (b) => {
    const [z0, z1]: P2 = [-2 * CRATE_HALF + 0.1, -0.1];
    for (const x of [-4.65, -1.55, 1.55, 4.65]) {
      const [x0, x1]: P2 = [x - CRATE_WIDE / 2, x + CRATE_WIDE / 2];
      b.box([x0, x1], [0, CRATE_HIGH], [z0, z1], m);
      for (const f of [frame(x0, 0, z1), frame(x1, 0, z0, Math.PI)]) {
        for (const u of [0.6, 1.15, 1.7, 2.25]) {
          b.block(f, [u - 0.05, u + 0.05], [0.2, CRATE_HIGH - 0.2], [0, 0.06], white);
        }
      }
    }
  };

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
    b.strut([x * 0.7, girder + 2, middle], [x, 24, middle], 0.42, dark);
  }
  b.box([-8.1, 4.1], [21.4, 24], [middle - 1.25, middle + 1.25], red);
  // Those that wait below it.
  [blue, ocher, red, blue, ocher, blue].forEach((m, i) => {
    const [x, y] = [i % 2 === 0 ? -6.3 : 6.3, Math.floor(i / 4) * 2.6];
    const z = middle + (Math.floor((i % 4) / 2) - 0.5) * 3.2;
    b.box([x - 6.1, x + 6.1], [y, y + 2.58], [z - 1.25, z + 1.25], m);
  });
}

// ---------- the ground ----------

function terminalSite(b: Builder): void {
  const [width, , depth] = MODELS.terminalSite;
  const half = width / 2;
  const top = PLINTH;
  b.box([-half, half], [0, top], [-depth, 0], concrete);
  // Two lanes for the trucks, with yellow lines along them.
  for (const [z0, z1] of [
    [-91, -83],
    [-43, -37],
  ] as const) {
    b.box([-half, half], [top, top + 0.05], [z0, z1], asphalt);
    for (const z of [z0, z1 - 0.3]) {
      b.box([-half, half], [top + 0.05, top + 0.1], [z, z + 0.3], line);
    }
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  terminalSite: { build: terminalSite },
  cargoBlue: { build: cargo(blue) },
  cargoGreen: { build: cargo(green) },
  cargoOcher: { build: cargo(ocher) },
  cargoOpenBlue: { build: cargoOpen(blue) },
  cargoOpenGreen: { build: cargoOpen(green) },
  cargoOpenOcher: { build: cargoOpen(ocher) },
  cargoCold: { build: cargoCold },
  cargoPower: { build: cargoPower },
  cargoShut: { build: shut },
  cargoAjar: { build: ajar },
  cargoGlow: { build: glow },
  appParcel: { build: appParcel },
  appParcelOpen: { build: appParcelOpen },
  appParcelGlow: { build: appParcelGlow },
  sandpit: { build: sandpit },
  crateBlue: { build: crates(blue) },
  crateRed: { build: crates(red) },
  crateSand: { build: crates(ocher) },
  portalCrane: { build: portalCrane },
};
