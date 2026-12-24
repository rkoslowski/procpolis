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
import { ledge, P, slab, type LandmarkBuild } from './parts';

// The Tacheles, and a small hostel next to it. Which model means what is decided in layout/tacheles.ts, which
// also has their sizes and windows. In meters: x from the middle, the front at z = 0.

const ashlar = paint(Surface.Stone, '#9b8f7b');
const base = paint(Surface.Rustic, '#7f7566');
const rubble = paint(Surface.Firewall, '#8a5f4b');
const slabs = paint(Surface.Plaster, '#8d877c');
const inside = paint(Surface.Plaster, '#6b6459');
const dark = paint(Surface.Paint, '#1d1b19');
const sand = paint(Surface.Gravel, '#a8987a');
const yellow = paint(Surface.Plaster, '#d9b56a');
const COLORS = ['#6e4a3f', '#75694a', '#46586a', '#4d5f50'].map((color) =>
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
        r() < 0.5 ? colorOf(i) : dark,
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
  // What fell down.
  for (let i = 0; i < 26; i++) {
    const s = 0.5 + r() * 1.4;
    const at: P2 = [x(12) + r() * 22, -8 - r() * 20];
    b.box([at[0], at[0] + s * 1.4], [0, s], [at[1], at[1] + s], r() < 0.5 ? rubble : ashlar);
  }
}

function hostel(b: Builder): void {
  const front: Front = FRONTS.hostel;
  const [width, , depth] = MODELS.hostel;
  const [wide, back] = [width / 2 - 1, -depth + 0.8];
  const top = front.base + 3 * front.floor;
  wallOf(b, front, -0.6, 'box', yellow);
  b.box([-wide, wide], [0, front.base], [back, -0.6], base);
  b.box([-wide, wide], [front.base, top], [back, -2.4], yellow);
  for (const s of [-1, 1]) {
    b.box(
      s < 0 ? [-wide, -wide + 0.3] : [wide - 0.3, wide],
      [front.base, top],
      [-2.4, -0.62],
      yellow,
    );
  }
  ledge(b, { x: [-wide, wide], z: [back, -0.6] }, top, 0.5, 0.4, P.trim, P.roofing);
  // The door, and windows of the common room.
  const f = frame(0, 0, -0.6);
  b.block(f, [-1.3, 1.3], [0, 3], [0, 0.2], P.green);
  for (const u of [-6.6, 6.6]) {
    b.block(f, [u - 2.4, u + 2.4], [0.9, 3], [0, 0.12], dark);
  }
}

function guestSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.guestSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], sand);
  b.box([-half, half], [PLINTH, PLINTH + 0.1], [-11, -0.1], P.path);
  for (const [x, z] of [
    [-46, -5],
    [-28, -5],
    [2, -5],
    [26, -6],
    [-44, -52],
    [24, -52],
  ] as const) {
    tree(b, r, x, z, 8 + r() * 2, PLINTH);
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  guestSite: { build: guestSite },
  ruin: { build: ruin },
  hostel: { build: hostel },
  guestLight: { build: slab(MODELS.guestLight) },
};
