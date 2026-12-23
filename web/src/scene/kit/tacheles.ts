import { PLINTH } from '../../layout/landmark';
import { FRONTS, GATE_FLOORS, MODELS, WINDOW, windowsOf, type Front } from '../../layout/tacheles';
import {
  frame,
  paint,
  Surface,
  type Builder,
  type Opening,
  type P2,
  type P3,
  type Paint,
  type Random,
} from './builder';
import { tree } from './park';
import { ledge, P, ring, slab, type LandmarkBuild } from './parts';

// The Tacheles, and two houses that take in strangers. Which model means what is decided in layout/tacheles.ts, which
// also has their sizes and windows. In meters: x from the middle, the front at z = 0.

const ashlar = paint(Surface.Stone, '#9b8f7b');
const base = paint(Surface.Rustic, '#7f7566');
const rubble = paint(Surface.Firewall, '#8a5f4b');
const slabs = paint(Surface.Plaster, '#8d877c');
const inside = paint(Surface.Plaster, '#6b6459');
const dark = paint(Surface.Paint, '#1d1b19');
const sand = paint(Surface.Gravel, '#a8987a');
const yellow = paint(Surface.Plaster, '#d9b56a');
const gray = paint(Surface.Plaster, '#7e8583');
const shutter = paint(Surface.Wood, '#35443d');
const rust = paint(Surface.Metal, '#8a4b2a');
const COLORS = ['#d8432f', '#e9b52c', '#2f7fb5', '#3f9a5b', '#e6e2d6', '#8a3f8f'].map((color) =>
  paint(Surface.Paint, color),
);
const colorOf = (i: number): Paint => COLORS[i % COLORS.length] ?? dark;

/** The windows of one bay, relative to its left edge. */
function openings(front: Front, bay: number, fill: Opening['fill']): Opening[] {
  const middle = (bay + 0.5 - front.floors.length / 2) * front.bay;
  return windowsOf(front)
    .filter(([x]) => Math.abs(x - middle) < 0.01)
    .map(([, y]) => ({
      u0: (front.bay - WINDOW.width) / 2,
      u1: (front.bay + WINDOW.width) / 2,
      v0: y,
      v1: y + WINDOW.height,
      fill,
      depth: 0.45,
    }));
}
/** A front, bay by bay and floor by floor, so that a wall with several rows of windows has all of them. */
function wallOf(b: Builder, front: Front, z: number, fill: Opening['fill'], m: Paint): void {
  const { bay, floor, base: low, floors, gate = [] } = front;
  floors.forEach((count, i) => {
    const f = frame((i - floors.length / 2) * bay, 0, z);
    const all = openings(front, i, fill);
    for (let k = gate.includes(i) ? GATE_FLOORS : 0; k < count; k++) {
      const v0 = low + k * floor;
      b.wall(
        f,
        [0, bay],
        [v0, v0 + floor],
        all.filter((o) => o.v0 > v0 && o.v0 < v0 + floor),
        m,
      );
    }
  });
}

function ruin(b: Builder, r: Random): void {
  const depth = MODELS.ruin[2];
  const front: Front = FRONTS.ruin;
  const { bay, floor, floors, base: low, gate = [] } = front;
  const half = (floors.length * bay) / 2;
  const x = (i: number): number => i * bay - half;
  const z = -0.6;
  wallOf(b, front, z, 'plain', ashlar);
  floors.forEach((count, i) => {
    const [x0, x1] = [x(i), x(i + 1)];
    const top = low + count * floor;
    const isGate = gate.includes(i);
    // Old shops on the ground floor, all of them walled up or painted.
    if (!isGate) {
      b.box([x0, x1], [0, low], [-2, z], base);
      b.box(
        [x0 + 0.6, x1 - 0.6],
        [0.2, low - 1.2],
        [z - 0.1, z + 0.08],
        r() < 0.6 ? colorOf(i) : dark,
      );
    }
    // The floors behind the front end where the bomb hit. Their edges are open to the right and to the back.
    const deep = depth - 2 - (i > 10 ? (i - 10) * 2.4 : 0) - r() * 1.5;
    for (let k = isGate ? GATE_FLOORS : 0; k <= count; k++) {
      const y = low + k * floor;
      b.box([x0, x1], [y - 0.4, y], [-deep, z - 0.5], k === count ? P.roofing : slabs);
    }
    const next = floors[i + 1] ?? 0;
    if (count > next || i % 3 === 2) {
      b.box(
        [x1 - 0.5, x1],
        [isGate ? low + GATE_FLOORS * floor : 0, top],
        [-deep, z - 0.5],
        rubble,
      );
    }
    if (count === 5) {
      b.box([x0, x1], [top, top + 0.9], [-1.8, 0], ashlar);
    }
  });
  b.box([-half, -half + 0.5], [0, low + 5 * floor], [-depth + 3, z - 0.5], rubble);
  b.box([-half + 0.5, x(6)], [low, low + 5 * floor], [-depth + 2.6, -depth + 3.2], inside);
  // Pillars between the windows, up to the cornice.
  for (let i = 0; i <= 11; i++) {
    if (i < 7 || i > 9) {
      b.box([x(i) - 0.45, x(i) + 0.45], [low, low + 5 * floor], [z, 0], ashlar);
    }
  }
  // The arch, as high as three floors, through the whole house.
  const [left, right] = [x(gate[0] ?? 0), x((gate[gate.length - 1] ?? 0) + 1)];
  const radius = (right - left) / 2;
  const spring = low + GATE_FLOORS * floor - radius;
  const n = b.detailed ? 16 : 6;
  const at = (k: number, away: number): P3 => {
    const a = Math.PI - (Math.PI * k) / n;
    return [(left + right) / 2 + Math.cos(a) * radius, spring + Math.sin(a) * radius, away];
  };
  const lid = low + GATE_FLOORS * floor;
  for (let k = 0; k < n; k++) {
    const [a, c] = [at(k, z), at(k + 1, z)];
    b.quad([a, c, [c[0], lid, z], [a[0], lid, z]], ashlar);
    b.quad([at(k, z), at(k, -12), at(k + 1, -12), at(k + 1, z)], inside);
  }
  for (const [from, to] of [
    [left - 0.01, left + 0.7],
    [right - 0.7, right + 0.01],
  ] as const) {
    b.box([from, to], [0, spring], [-12, z], ashlar);
  }
  // A mural on the wall that is left of the middle, and what fell down.
  for (let i = 0; i < 5; i++) {
    ring(b, [x(3), low + 2 * floor], [4.6 - i * 0.95, 5.5 - i * 0.95], 0.02, colorOf(i));
  }
  for (let i = 0; i < 26; i++) {
    const s = 0.5 + r() * 1.4;
    const at: P2 = [x(12) + r() * 22, -8 - r() * 20];
    b.box([at[0], at[0] + s * 1.4], [0, s], [at[1], at[1] + s], r() < 0.5 ? rubble : ashlar);
  }
}

function house(b: Builder, front: Front, m: Paint, top: number, roof: Paint): void {
  const wide = (front.floors.length * front.bay) / 2;
  const block = { x: [-wide, wide] as P2, z: [-18.6, -0.6] as P2 };
  wallOf(b, front, -0.6, 'box', m);
  b.box([-wide, wide], [0, front.base], [-18.6, -0.6], base);
  b.box([-wide, wide], [front.base, top], [-18.6, -2.4], m);
  for (const s of [-1, 1]) {
    b.box(s < 0 ? [-wide, -wide + 0.3] : [wide - 0.3, wide], [front.base, top], [-2.4, -0.62], m);
  }
  ledge(b, block, top, 0.5, 0.4, P.trim);
  b.sweep(
    [-wide - 0.3, wide + 0.3],
    [
      [-0.2, top + 0.5],
      [-5, top + 5],
      [-14, top + 5],
      [-19, top + 0.5],
    ],
    [roof, P.zinc, roof],
    m,
  );
}

function inn(b: Builder): void {
  const front: Front = FRONTS.inn;
  house(b, front, yellow, 17, P.tile);
  // The door with its lamps, and an awning.
  const f = frame(0, 0, -0.6);
  b.block(f, [-2, 2], [0, 4], [0, 0.25], P.trim);
  b.block(f, [-1.4, 1.4], [0, 3.5], [0.2, 0.32], P.green);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 2; i++) {
      const u = side * (5 + i * 4.2);
      b.block(f, [u - 1.6, u + 1.6], [0.9, 4], [0, 0.15], dark);
    }
  }
  // Flags of places that do not exist, or somebody would miss theirs.
  for (let i = 0; i < 5; i++) {
    const x = -9.6 + i * 4.4;
    const y = 22;
    b.box([x - 0.12, x + 0.12], [y - 4, y + 6.6], [-7.2, -6.9], P.iron);
    for (const [angle, z] of [
      [0, -6.95],
      [Math.PI, -7.15],
    ] as const) {
      for (let k = 0; k < 3; k++) {
        const [u0, u1] = angle === 0 ? [0.1, 3.4] : [-3.4, -0.1];
        const v = y + 4 + k * 0.8;
        b.face(frame(x, 0, z, angle), u0, u1, v, v + 0.8, 0, colorOf(i * 2 + k + (i % 2)));
      }
    }
  }
}

function shuttered(b: Builder): void {
  const front: Front = FRONTS.shuttered;
  house(b, front, gray, 17, P.tileDark);
  const f = frame(0, 0, -0.6);
  for (const [x, y] of windowsOf(front)) {
    // Two leaves that don't quite meet.
    for (const [u0, u1] of [
      [x - WINDOW.width / 2 - 0.1, x - 0.12],
      [x + 0.12, x + WINDOW.width / 2 + 0.1],
    ] as const) {
      b.block(f, [u0, u1], [y - 0.1, y + WINDOW.height + 0.1], [-0.1, 0.14], shutter);
    }
    b.block(f, [x - 1.1, x + 1.1], [y - 0.35, y - 0.1], [0, 0.3], P.trim);
  }
}

function guestSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.guestSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], sand);
  b.box([-half, half], [PLINTH, PLINTH + 0.1], [-42, -0.1], P.path);
  b.box([-half + 1, -7], [PLINTH, PLINTH + 0.25], [-36, -8], P.lawn);
  b.box([7, half - 1], [PLINTH, PLINTH + 0.25], [-36, -8], P.lawn);
  for (const [x, z] of [
    [-37, -14],
    [-24, -28],
    [36, -13],
    [25, -29],
    [-39, -82],
    [39, -84],
  ] as const) {
    tree(b, r, x, z, 9 + r() * 3, PLINTH);
  }
  // Sculptures of scrap, as they stood in the yard.
  for (const [x, z] of [
    [-13, -16],
    [14, -20],
    [-6, -86],
    [16, -88],
  ] as const) {
    let from: P3 = [x, PLINTH, z];
    for (let i = 0; i < 6; i++) {
      const to: P3 = [x + (r() - 0.5) * 4, PLINTH + 1.4 * (i + 1), z + (r() - 0.5) * 3];
      b.strut(from, to, 0.55, i % 3 === 1 ? colorOf(i + Math.floor(r() * 6)) : rust);
      from = to;
    }
    b.box([from[0] - 0.8, from[0] + 0.8], [from[1], from[1] + 1.4], [z - 0.7, z + 0.7], rust);
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  guestSite: { build: guestSite },
  ruin: { build: ruin },
  inn: { build: inn },
  shuttered: { build: shuttered },
  guestLight: { build: slab(MODELS.guestLight) },
  guestCrack: { build: slab(MODELS.guestCrack) },
  guestHut: {
    build: (b) => {
      b.box([-2.8, 2.8], [0, 3.8], [-5.8, -0.2], rust, P.zinc);
    },
  },
};
