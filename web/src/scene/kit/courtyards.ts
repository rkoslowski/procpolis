import { MODELS, YARD_WINDOWS } from '../../layout/courtyards';
import { PLINTH } from '../../layout/landmark';
import {
  frame,
  paint,
  Surface,
  type Builder,
  type Frame,
  type Opening,
  type P2,
  type P3,
  type Paint,
  type Random,
} from './builder';
import { tree } from './park';
import { LAMP, ledge, P, slab, type LandmarkBuild } from './parts';

// The courtyards of the Hackesche Höfe, with walls of glazed brick. Which model means what is decided in
// layout/courtyards.ts, which also has their sizes. In meters: x from the middle, the front at z = 0.

const cream = paint(Surface.Ceramic, '#e6e0cd');
const cobalt = paint(Surface.Ceramic, '#2c4f86');
const brown = paint(Surface.Ceramic, '#7a4a30');
const ocher = paint(Surface.Ceramic, '#cf9a4a');
const olive = paint(Surface.Ceramic, '#5d6f45');
const plaster = paint(Surface.Plaster, '#d5cbb4');
const wallPaint = paint(Surface.Brick, '#9c6147');
const cap = paint(Surface.Stone, '#bdb4a2');
const yard = paint(Surface.Slabs, '#a89f90');
const street = paint(Surface.Slabs, '#8f887c');
const white = paint(Surface.Paint, '#eae6dc');
const dark = paint(Surface.Paint, '#1b1c1e');
const wood = paint(Surface.Wood, '#6e4a30');
const steel = paint(Surface.Metal, '#8d979c');

const HALF = 17;
const TOP = 13.2;
const FLOOR = 4;

interface Colors {
  readonly wall: Paint;
  readonly stripe: Paint;
  readonly roof: Paint;
}

/** A wall to the yard: glazed, with stripes between its windows. */
function glazed(
  b: Builder,
  f: Frame,
  width: number,
  at: readonly number[],
  { wall, stripe }: Colors,
) {
  YARD_WINDOWS.y.forEach((sill, k) => {
    const openings = at.map((u): Opening => ({
      u0: u - 1,
      u1: u + 1,
      v0: sill,
      v1: sill + 2.4,
      fill: 'box',
      arch: k === 2 ? 'round' : 'segment',
      depth: 0.25,
    }));
    const top = k === 2 ? TOP : (k + 1) * FLOOR + 0.4;
    b.wall(f, [0, width], [k === 0 ? 0 : k * FLOOR + 0.4, top], openings, wall);
    b.block(f, [0, width], [top - 0.4, top], [0, 0.1], stripe);
  });
  for (let i = 0; i <= at.length; i++) {
    const left = at[i - 1];
    const right = at[i];
    const u =
      left === undefined
        ? (right ?? 0) - 1.8
        : right === undefined
          ? left + 1.8
          : (left + right) / 2;
    if (u > 0.3 && u < width - 0.3) {
      b.block(f, [u - 0.3, u + 0.3], [0, TOP], [0, 0.14], stripe);
    }
  }
}

/** Three wings around a yard. The front is open: there stand the wall and the gate. */
function wings(b: Builder, colors: Colors): void {
  const back = YARD_WINDOWS.z;
  const inner = 9;
  b.box([-HALF, HALF], [0, 0.3], [-33, -2], yard);
  // Behind the glaze is plain plaster, as in all of Berlin.
  b.box([-HALF, HALF], [0, TOP], [-33, back - 0.4], plaster);
  b.box([-HALF, -inner - 0.4], [0, TOP], [back - 0.4, -5], plaster);
  b.box([inner + 0.4, HALF], [0, TOP], [back - 0.4, -5], plaster);
  glazed(
    b,
    frame(-inner, 0, back),
    2 * inner,
    YARD_WINDOWS.x.map((x) => x + inner),
    colors,
  );
  const side = -5 - back;
  const at = [2.4, 7, 11.6, 16.2];
  glazed(b, frame(-inner, 0, -5, Math.PI / 2), side, at, colors);
  glazed(b, frame(inner, 0, back, -Math.PI / 2), side, at, colors);
  // The ends of the wings look to the street.
  for (const x of [-HALF, inner]) {
    glazed(b, frame(x, 0, -4.9), HALF - inner, [2.2, 5.8], colors);
  }
  for (const [x, z] of [
    [
      [-HALF, HALF],
      [-33, back],
    ],
    [
      [-HALF, -inner],
      [back, -5],
    ],
    [
      [inner, HALF],
      [back, -5],
    ],
  ] as const) {
    ledge(b, { x, z }, TOP, 0.35, 0.25, cap);
  }
  // Roofs that lean to the outside, so the yard has light.
  b.sweep(
    [-HALF, HALF],
    [
      [back + 0.2, TOP + 0.3],
      [-28, 18.4],
      [-33.3, TOP + 0.3],
    ],
    [colors.roof],
    plaster,
  );
  for (const s of [-1, 1]) {
    const x = (away: number): number => s * away;
    const ridge = 13;
    const quad = (a: P3, c: P3, d: P3, e: P3): void => {
      if (s > 0) {
        b.quad([a, c, d, e], colors.roof);
      } else {
        b.quad([c, a, e, d], colors.roof);
      }
    };
    const y = TOP + 0.3;
    quad(
      [x(HALF + 0.3), y, -5],
      [x(HALF + 0.3), y, -28],
      [x(ridge), 17.4, -28],
      [x(ridge), 17.4, -7],
    );
    quad(
      [x(inner - 0.3), y, -28],
      [x(inner - 0.3), y, -5],
      [x(ridge), 17.4, -7],
      [x(ridge), 17.4, -28],
    );
    quad(
      [x(inner - 0.3), y, -5],
      [x(HALF + 0.3), y, -5],
      [x(ridge), 17.4, -7],
      [x(ridge), 17.4, -7],
    );
  }
}

/** The right half of the wall at the front, and the posts of the gate. */
function frontWall(b: Builder): void {
  b.box([3.4, HALF], [0, 4.4], [-3.5, -2.7], wallPaint);
  b.box([3.4, HALF + 0.2], [4.4, 4.8], [-3.7, -2.5], cap);
  for (const x of [-4, 3.3]) {
    b.box([x, x + 0.7], [0, 5], [-3.7, -2.5], cap);
  }
}

const court =
  (colors: Colors): LandmarkBuild['build'] =>
  (b, r) => {
    wings(b, colors);
    frontWall(b);
    tree(b, r, -4.4, -16, 9, 0.3);
    // A well with a rim of tiles.
    b.lathe(
      [4, -14],
      [
        [1.9, 0.3],
        [1.9, 1.3],
        [1.5, 1.3],
        [1.5, 0.7],
        [0, 0.7],
      ],
      16,
      colors.stripe,
      0,
      8,
    );
  };

/** A house of its own inside high walls: a whole computer in the computer. */
function machineCourt(b: Builder): void {
  b.box([-HALF, HALF], [0, 0.3], [-33, -2], yard);
  for (const [x, z] of [
    [
      [-HALF, HALF],
      [-33, -32],
    ],
    [
      [-HALF, -HALF + 1],
      [-32, -4],
    ],
    [
      [HALF - 1, HALF],
      [-32, -4],
    ],
  ] as const) {
    b.box(x, [0, 9], z, wallPaint);
    b.box(x, [9, 9.5], z, cap);
  }
  frontWall(b);
  const colors: Colors = { wall: cream, stripe: steel, roof: P.zinc };
  b.box([-9.4, 9.4], [0.3, TOP], [-31, YARD_WINDOWS.z - 0.4], plaster);
  glazed(
    b,
    frame(-9.4, 0, YARD_WINDOWS.z),
    18.8,
    YARD_WINDOWS.x.map((x) => x + 9.4),
    colors,
  );
  b.sweep(
    [-9.8, 9.8],
    [
      [-23.6, TOP],
      [-27.5, 18],
      [-31.4, TOP],
    ],
    [P.zinc],
    plaster,
  );
  b.box([-0.2, 0.2], [17.8, 21], [-27.7, -27.3], steel);
}

function courtWall(b: Builder): void {
  b.box([-6.8, 6.8], [0, 4.4], [-1.3, -0.5], wallPaint);
  b.box([-6.8, 6.8], [4.4, 4.8], [-1.5, -0.3], cap);
}

/** The same wall with a hole that somebody can walk through, and what fell out of it. */
function courtBreach(b: Builder, r: Random): void {
  const z: P2 = [-5.4, -4.6];
  const steps: readonly (readonly [number, number, number])[] = [
    [-6.8, -4, 4.4],
    [-4, -3.2, 3.6],
    [-3.2, -2.6, 2.2],
    [-2.6, -2, 0.9],
    [2.2, 2.8, 1.2],
    [2.8, 3.6, 2.6],
    [3.6, 4.4, 3.8],
    [4.4, 6.8, 4.4],
  ];
  for (const [x0, x1, top] of steps) {
    b.box([x0, x1], [0, top], z, wallPaint);
    if (top > 4) {
      b.box([x0, x1], [4.4, 4.8], [z[0] - 0.2, z[1] + 0.2], cap);
    }
  }
  for (let i = 0; i < 16; i++) {
    const s = 0.45 + r() * 0.6;
    const [x, away] = [-3 + r() * 6, -4.4 + r() * 3.4];
    b.box([x, x + s * 1.4], [0, s], [away, away + s], wallPaint);
  }
}

/** A red light in the hole, and its edge. */
function breachGlow(b: Builder): void {
  const f = frame(0, 0, -5.6);
  b.face(f, -2.7, 2.9, 0.1, 1.2, 0, LAMP);
  b.face(f, -3.3, 3.7, 1.2, 4.3, 0, LAMP);
  b.box([-3.4, 3.8], [0.02, 0.12], [-4.5, -0.6], LAMP);
}

function gateLeaf(b: Builder, f: Frame): void {
  b.block(f, [0, 3.2], [0.2, 4.2], [-0.12, 0.12], wood);
  b.block({ ...f, nx: -f.nx, nz: -f.nz }, [-3.2, 0], [0.2, 4.2], [0.05, 0.13], wood);
  for (const v of [1, 3.2]) {
    b.block(f, [0.1, 3], [v, v + 0.3], [0.12, 0.24], P.iron);
  }
}

function gateShut(b: Builder): void {
  gateLeaf(b, frame(-3.25, 0, -0.6));
  gateLeaf(b, frame(0.05, 0, -0.6));
  b.box([-0.35, 0.35], [2, 2.8], [-0.5, -0.1], P.iron);
}

/** Both leaves open to the street, with a mat, a letterbox and the sign of a house. */
function gateHome(b: Builder): void {
  gateLeaf(b, frame(-3.2, 0, -3.4, -Math.PI / 2));
  gateLeaf(b, frame(3.2, 0, -3.4, -Math.PI / 2));
  b.box([-2.6, 2.6], [0.02, 0.2], [-8, -1.2], paint(Surface.Paint, '#9c3b34'));
}

/** A lit house over the open gate. */
function homeLight(b: Builder): void {
  const f = frame(0, 3.4, -3);
  b.face(f, -1, 1, 0, 1.1, 0, LAMP);
  b.quad(
    [
      [-1.4, 4.5, -3],
      [1.4, 4.5, -3],
      [0, 5.6, -3],
      [0, 5.6, -3],
    ],
    LAMP,
  );
}

function courtLamp(b: Builder): void {
  b.box([-0.75, 0.75], [0, 1.8], [-1.75, -0.25], LAMP);
  b.quad(
    [
      [-0.95, 1.8, -0.05],
      [0.95, 1.8, -0.05],
      [0, 2.5, -1],
      [0, 2.5, -1],
    ],
    LAMP,
  );
  b.quad(
    [
      [0.95, 1.8, -0.05],
      [0.95, 1.8, -1.95],
      [0, 2.5, -1],
      [0, 2.5, -1],
    ],
    LAMP,
  );
  b.quad(
    [
      [-0.95, 1.8, -1.95],
      [-0.95, 1.8, -0.05],
      [0, 2.5, -1],
      [0, 2.5, -1],
    ],
    LAMP,
  );
}

/** A hut on its own ground. The fence comes panel by panel. */
function pen(b: Builder): void {
  b.box([-6.2, 6.2], [0, 0.2], [-12.7, -0.3], yard);
  b.box([-2.4, 2.4], [0.2, 3.2], [-8.6, -4.4], white);
  b.sweep(
    [-2.8, 2.8],
    [
      [-4, 3.2],
      [-6.5, 4.6],
      [-9, 3.2],
    ],
    [P.zinc],
    white,
  );
  const f = frame(0, 0.2, -4.4);
  b.face(f, -0.5, 0.5, 0, 2, 0.04, wood);
  b.face(f, 1.1, 2, 1, 2, 0.04, dark);
}

function penPanel(b: Builder): void {
  for (const y of [1, 3]) {
    b.box([-2.75, 2.75], [y, y + 0.3], [-0.3, -0.15], white);
  }
  for (let i = 0; i < 8; i++) {
    const x = -2.4 + i * 0.68;
    b.box([x - 0.23, x + 0.23], [0.2, i % 2 === 0 ? 4 : 3.8], [-0.45, -0.3], white);
  }
}

function courtSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.courtSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], street);
  b.box([-half + 1, half - 1], [PLINTH, PLINTH + 0.12], [-42, -2], P.lawn);
  b.box([-half + 1, half - 1], [PLINTH, PLINTH + 0.18], [-23.4, -20.6], P.path);
  for (let i = 0; i < 6; i++) {
    tree(b, r, 17, -56 - i * 20, 8.5 + r() * 2, PLINTH);
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  courtSite: { build: courtSite },
  court: { build: court({ wall: cream, stripe: cobalt, roof: P.tile }) },
  appCourt: { build: court({ wall: ocher, stripe: brown, roof: P.tileDark }) },
  machineCourt: { build: machineCourt },
  courtWall: { build: courtWall },
  courtBreach: { build: courtBreach },
  breachGlow: { build: breachGlow },
  gateShut: { build: gateShut },
  gateHome: { build: gateHome },
  homeLight: { build: homeLight },
  courtLamp: { build: courtLamp },
  courtWindow: { build: slab(MODELS.courtWindow) },
  pen: { build: pen },
  penPanel: { build: penPanel },
  courtShed: {
    build: (b) => {
      b.box([-2.8, 2.8], [0, 3.8], [-5.8, -0.2], olive, P.roofing);
    },
  },
};
