import { PLINTH } from '../../layout/landmark';
import { MODELS } from '../../layout/metro';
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
import { LAMP, P, ring, type LandmarkBuild } from './parts';

// A station of the U-Bahn, cut open like a doll's house. Which model means what is decided in layout/metro.ts, which also
// has their sizes. In meters: x from the middle, the front at z = 0. Bays stand next to each other without a gap.

const [BAY, LEVEL, DEEP] = MODELS.hallBay;
const HALF = BAY / 2;

const concrete = paint(Surface.Plaster, '#a39e94');
const raw = paint(Surface.Plaster, '#6f6c67');
const tiles = paint(Surface.Ceramic, '#d9cfa8');
const band = paint(Surface.Ceramic, '#2f6d62');
const column = paint(Surface.Metal, '#2f6d5c');
const platform = paint(Surface.Slabs, '#b9b2a4');
const edge = paint(Surface.Paint, '#e8e4d8');
const blue = paint(Surface.Paint, '#1c4f9c');
const white = paint(Surface.Paint, '#efede6');
const ballast = paint(Surface.Gravel, '#5e564c');
const earth = paint(Surface.Gravel, '#6b4f38');
const steel = paint(Surface.Metal, '#9aa1a5');
const brass = paint(Surface.Metal, '#a8843f');
const yellow = paint(Surface.Paint, '#e9b820');
const dark = paint(Surface.Paint, '#1c1d1f');
const rust = paint(Surface.Brick, '#5d4438');

/** The shell of every bay: a slab above and below, and the back wall. */
function shell(b: Builder, wall: Paint, slab: Paint, floor: Paint): void {
  b.box([-HALF, HALF], [0, 0.9], [-DEEP, 0], slab, floor);
  b.box([-HALF, HALF], [LEVEL - 0.8, LEVEL], [-DEEP, 0], slab);
  b.box([-HALF, HALF], [0.9, LEVEL - 0.8], [-DEEP, -DEEP + 0.5], wall);
}

function tunnelBay(b: Builder): void {
  shell(b, rust, raw, ballast);
  // Two tracks, and between them the pillars that carry the halls above.
  for (const z of [-9, -21]) {
    for (const rail of [-1.5, 1.5]) {
      b.box([-HALF, HALF], [1, 1.3], [z + rail - 0.22, z + rail + 0.22], steel);
    }
    for (let i = 0; b.detailed && i < 8; i++) {
      const x = -HALF + 0.5 + i;
      b.box([x - 0.18, x + 0.18], [0.85, 1.05], [z - 2.2, z + 2.2], P.bronze);
    }
  }
  b.box([-0.5, 0.5], [0.9, LEVEL - 0.8], [-15.6, -14.4], raw);
}

function hallBay(b: Builder): void {
  shell(b, tiles, concrete, platform);
  const back = frame(-HALF, 0, -DEEP + 0.55);
  b.face(back, 0, BAY, 1.6, 2.6, 0, band);
  b.face(back, 0, BAY, 10.6, 11.4, 0, band);
  // The name of the station: every second one is a place to sit instead.
  b.block(back, [1, 7], [6, 7.8], [0, 0.15], blue);
  b.face(back, 1.6, 6.4, 6.7, 7.1, 0.17, white);
  for (const z of [-6, -22]) {
    b.box([-0.45, 0.45], [0.9, LEVEL - 1.6], [z - 0.45, z + 0.45], column);
    b.box([-1, 1], [LEVEL - 1.6, LEVEL - 0.8], [z - 0.8, z + 0.8], column);
  }
  b.box([-HALF, HALF], [0.9, 1], [-1.2, -0.6], edge);
  b.box([-1.8, 1.8], [1.5, 1.7], [-15, -13.8], P.bronze);
  b.box([-1.6, 1.6], [0.9, 1.5], [-14.7, -14.2], P.iron);
}

/** Behind a vault door: bare concrete and rows of lockers, as below the old department store. */
function vaultBay(b: Builder): void {
  shell(b, raw, raw, raw);
  const back = frame(-HALF, 0, -DEEP + 0.55);
  for (let i = 0; i < 6; i++) {
    for (let k = 0; k < 7; k++) {
      b.block(
        back,
        [0.4 + i * 1.22, 1.4 + i * 1.22],
        [1.4 + k * 1.4, 2.6 + k * 1.4],
        [0, 0.35],
        brass,
      );
    }
  }
  for (const s of [-1, 1]) {
    b.box([s * 3.4 - 0.6, s * 3.4 + 0.6], [0.9, LEVEL - 0.8], [-9.6, -8.4], raw);
  }
  // Bars, as they still hang there.
  for (let i = 0; i < 9; i++) {
    const x = -HALF + 0.4 + i * 0.9;
    b.box([x - 0.07, x + 0.07], [0.9, LEVEL - 0.8], [-18.1, -17.9], P.iron);
  }
}

/** Lamps along the ceiling, and the light they throw on the wall. */
function stationLight(b: Builder): void {
  for (const z of [-3, -14]) {
    b.box([-HALF + 0.8, HALF - 0.8], [LEVEL - 1.7, LEVEL - 1.1], [z - 0.5, z + 0.5], LAMP);
  }
}

// ---------- trains ----------

function metroCar(b: Builder): void {
  const [long, , deep] = MODELS.metroCar;
  const half = long / 2 - 0.25;
  const z: P2 = [-deep + 0.4, -0.4];
  b.box([-half, half], [1, 5.4], z, yellow);
  b.sweep(
    [-half, half],
    [
      [z[1], 5.4],
      [z[1] - 0.7, 6.1],
      [z[0] + 0.7, 6.1],
      [z[0], 5.4],
    ],
    [concrete],
    yellow,
  );
  b.box([-half + 0.6, half - 0.6], [0.4, 1], [z[0] + 0.4, z[1] - 0.4], dark);
  for (const s of [-1, 1]) {
    for (const x of [s * 5.6 - 1, s * 5.6 + 1]) {
      b.box([x - 0.55, x + 0.55], [0, 1.1], [z[0] + 0.3, z[1] - 0.3], P.iron);
    }
    const f = frame(s > 0 ? -half : half, 0, s > 0 ? z[1] : z[0], s > 0 ? 0 : Math.PI);
    b.face(f, 0.5, long - 1, 3, 4.7, 0.02, dark);
    for (const u of [3.4, 7.9, 12.4]) {
      b.block(f, [u - 0.85, u + 0.85], [1.2, 4.9], [0, 0.08], yellow);
      b.face(f, u - 0.6, u + 0.6, 3, 4.6, 0.1, dark);
    }
    b.face(f, 0, long - 0.5, 1.3, 1.6, 0.09, white);
    const end = frame(s * half, 0, s > 0 ? z[1] : z[0], (s * Math.PI) / 2);
    b.face(end, 0.6, deep - 1.4, 2.9, 4.8, 0.02, dark);
  }
}

function metroLight(b: Builder): void {
  const [long, , deep] = MODELS.metroLight;
  const f = frame(-long / 2 + 0.25, 0, -0.4);
  for (const [u0, u1] of [
    [0.7, 2.4],
    [4.4, 6.9],
    [8.9, 11.4],
    [13.4, 15.8],
  ] as const) {
    b.face(f, u0, u1, 3.1, 4.6, 0.05, LAMP);
  }
  const end = frame(long / 2 - 0.25, 0, -0.4, Math.PI / 2);
  b.face(end, 0.8, deep - 1.6, 3.1, 4.6, 0.05, LAMP);
}

/** What stays of a car that was taken away. */
function trolley(b: Builder): void {
  b.box([-8.2, 8.2], [0.8, 1.4], [-5, -0.4], P.zinc);
  for (const x of [-6.4, -4.6, 4.6, 6.4]) {
    b.box([x - 0.5, x + 0.5], [0, 0.9], [-4.8, -0.6], P.iron);
  }
}

// ---------- the vault ----------

const VAULT: P2 = [0, 6];

function rim(b: Builder, z: number): void {
  ring(b, VAULT, [4.7, 6], z, steel);
  const n = b.detailed ? 40 : 16;
  const at = (r: number, k: number, depth: number): P3 => {
    const a = (2 * Math.PI * k) / n;
    return [Math.cos(a) * r, VAULT[1] + Math.sin(a) * r, depth];
  };
  for (let k = 0; k < n; k++) {
    b.quad([at(6, k, z), at(6, k, z - 1.4), at(6, k + 1, z - 1.4), at(6, k + 1, z)], steel);
    b.quad([at(4.7, k + 1, z), at(4.7, k + 1, z - 1.4), at(4.7, k, z - 1.4), at(4.7, k, z)], brass);
  }
}

/** The leaf of the door, with its bolts and the wheel that turns them. */
function leaf(b: Builder, z: number): void {
  ring(b, VAULT, [0, 4.7], z, steel);
  ring(b, VAULT, [3.7, 4.1], z + 0.05, brass);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const [x, y] = [Math.cos(a), Math.sin(a)];
    b.strut(
      [x * 2.6, VAULT[1] + y * 2.6, z + 0.2],
      [x * 4.6, VAULT[1] + y * 4.6, z + 0.2],
      0.5,
      brass,
    );
  }
  ring(b, VAULT, [1.5, 1.9], z + 0.7, dark);
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3;
    const [x, y] = [Math.cos(a) * 1.8, Math.sin(a) * 1.8];
    b.strut([-x, VAULT[1] - y, z + 0.6], [x, VAULT[1] + y, z + 0.6], 0.35, dark);
  }
}

/** The wall in front of what is encrypted. */
function vaultWall(b: Builder): void {
  b.box([-5, 5], [0, LEVEL], [-3, 0], raw);
  b.box([-5, 5], [0, 0.9], [-0.1, 0.12], concrete);
  b.box([-5, 5], [LEVEL - 0.8, LEVEL], [-0.1, 0.12], concrete);
}

function vaultDoor(b: Builder): void {
  rim(b, -1);
  leaf(b, -0.95);
}

/** The same door, wide open: its leaf stands across the opening's right edge. */
function vaultOpen(b: Builder): void {
  const back = -MODELS.vaultOpen[2] + 2;
  rim(b, back);
  ring(b, VAULT, [0, 4.8], back - 0.05, dark);
  const n = b.detailed ? 32 : 14;
  const x = 5.4;
  const at = (r: number, k: number, side: number): P3 => {
    const a = (2 * Math.PI * k) / n;
    return [x + side, VAULT[1] + Math.sin(a) * r, back + 5 + Math.cos(a) * r];
  };
  const middle = (side: number): P3 => [x + side, VAULT[1], back + 5];
  for (let k = 0; k < n; k++) {
    b.quad([middle(-0.5), at(4.7, k, -0.5), at(4.7, k + 1, -0.5), middle(-0.5)], brass);
    b.quad([middle(0.5), at(4.7, k + 1, 0.5), at(4.7, k, 0.5), middle(0.5)], steel);
    b.quad([at(4.7, k, -0.5), at(4.7, k, 0.5), at(4.7, k + 1, 0.5), at(4.7, k + 1, -0.5)], steel);
  }
}

// ---------- the street and the ground ----------

function metroStairs(b: Builder): void {
  // A parapet around the stairs, and the pole of the sign.
  b.box([-3.6, 3.6], [0, 0.2], [-9.4, -0.6], platform);
  for (const x of [-3.4, 3]) {
    b.box([x, x + 0.4], [0.2, 1.7], [-9.2, -0.8], tiles);
  }
  b.box([-3.4, 3.4], [0.2, 1.7], [-9.2, -8.8], tiles);
  b.box([-2.9, 2.9], [0.2, 0.35], [-8.6, -1], dark);
  for (let i = 0; i < 5; i++) {
    b.box([-2.9, 2.9], [0.3, 0.9 - i * 0.12], [-1.8 - i * 0.8, -1.2 - i * 0.8], concrete);
  }
  // The blue cube with the white U on its pole.
  b.box([-3, -2.4], [1.7, 5], [-2, -1.4], P.iron);
  b.box([-3.9, -0.7], [5, 8.6], [-3, -0.6], blue);
  const sign = frame(-2.3, 5, -0.6);
  for (const u of [-0.75, 0.75]) {
    b.face(sign, u - 0.24, u + 0.24, 0.9, 3, 0.04, white);
  }
  b.face(sign, -0.99, 0.99, 0.6, 1.1, 0.04, white);
}

function soil(b: Builder): void {
  b.box([-5, 5], [0, 10], [-DEEP, 0], earth, P.lawn);
}

function metroSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.metroSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], paint(Surface.Gravel, '#8b8172'));
  // The yard: tracks from side to side.
  for (const z of [-9, -21, -33]) {
    for (const rail of [-1.3, 1.3]) {
      b.box(
        [-half + 1, half - 1],
        [PLINTH, PLINTH + 0.22],
        [z + rail - 0.2, z + rail + 0.2],
        steel,
      );
    }
  }
  for (let i = 0; i < 6; i++) {
    tree(b, r, -45 + i * 18, -158 + (i % 2) * 4, 9 + r() * 3, PLINTH);
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  metroSite: { build: metroSite },
  tunnelBay: { build: tunnelBay },
  hallBay: { build: hallBay },
  vaultBay: { build: vaultBay },
  stationLight: { build: stationLight },
  soil: { build: soil },
  metroCar: { build: metroCar },
  metroLight: { build: metroLight },
  trolley: { build: trolley },
  vaultWall: { build: vaultWall },
  vaultDoor: { build: vaultDoor },
  vaultOpen: { build: vaultOpen },
  shaft: {
    build: (b) => {
      b.box([-1.3, 1.3], [0, 10], [-0.4, 0], LAMP);
    },
  },
  metroStairs: { build: metroStairs },
  metroShed: {
    build: (b) => {
      b.box([-2.8, 2.8], [0, 3.8], [-5.8, -0.2], concrete, P.roofing);
    },
  },
};
