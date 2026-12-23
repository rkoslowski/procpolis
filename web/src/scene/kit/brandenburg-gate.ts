import { ARCHES, ARCHES_Y, MODELS, RIVER } from '../../layout/brandenburg-gate';
import { PLINTH } from '../../layout/landmark';
import { frame, paint, Surface, type Builder, type P2, type P3, type Random } from './builder';
import { tree } from './park';
import { LAMP, ledge, P, ring, type LandmarkBuild } from './parts';

// The Brandenburg Gate with its Quadriga, the Oberbaumbrücke, and what stands around them. Which model means what is
// decided in layout/brandenburg-gate.ts, which also has their sizes. In meters: x from the middle, the front at z = 0.

const sandstone = paint(Surface.Stone, '#c9b894');
const light = paint(Surface.Plaster, '#d6c8a6');
const patina = paint(Surface.Metal, '#5e9c86');
const plaza = paint(Surface.Slabs, '#a79f91');
const inside = paint(Surface.Slabs, '#958e82');
const asphalt = paint(Surface.Gravel, '#55555a');
const brick = paint(Surface.Brick, '#a4583c');
const glazed = paint(Surface.Ceramic, '#5c6f5a');
const stone = paint(Surface.Stone, '#b9b09d');
const water = paint(Surface.Metal, '#2d4b57');
const quay = paint(Surface.Stone, '#7a7468');
const white = paint(Surface.Paint, '#ece9e0');
const cloth = paint(Surface.Plaster, '#e3ddcd');
const wood = paint(Surface.Wood, '#8a6646');
const dark = paint(Surface.Paint, '#1c1d1f');

// ---------- the Brandenburg Gate ----------

/** The walls between the passages, with a column at both ends. */
const WALLS = [-26, -15.6, -5.2, 5.2, 15.6, 26] as const;

function column(b: Builder, x: number, z: number, height: number, radius: number): void {
  b.lathe(
    [x, z],
    [
      [radius * 1.25, 0.9],
      [radius * 1.25, 1.3],
      [radius, 1.5],
      [radius * 0.84, height - 1],
      [radius * 1.2, height - 0.4],
      [radius * 1.2, height],
    ],
    20,
    sandstone,
    0,
    10,
  );
  if (b.detailed) {
    // Flutes, as thin dark lines.
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8;
      const at = (r: number, y: number): P3 => [x + Math.sin(a) * r, y, z + Math.cos(a) * r];
      b.strut(at(radius * 0.99, 1.6), at(radius * 0.85, height - 1.1), 0.1, stone);
    }
  }
}

function brandenburg(b: Builder): void {
  const [width, height, depth] = MODELS.brandenburg;
  const half = width / 2;
  const top = 15;
  b.box([-half + 1.6, half - 1.6], [0, 0.9], [-depth + 0.6, -0.6], stone);
  for (const x of WALLS) {
    b.box([x - 0.7, x + 0.7], [0.9, top], [-depth + 2.6, -2.6], light);
    for (const z of [-depth + 2.4, -2.4]) {
      column(b, x, z, top, 1.25);
    }
  }
  // Entablature: a beam, a frieze of small blocks, a cornice; then the attic in steps.
  const beam = { x: [-28, 28] as P2, z: [-depth + 1.1, -1.1] as P2 };
  b.box(beam.x, [top, top + 1.5], beam.z, sandstone);
  b.box(beam.x, [top + 1.5, top + 3], beam.z, light);
  const f = frame(-28, 0, -1.1);
  for (let i = 0; i < 28; i++) {
    b.block(f, [0.55 + i * 2, 1.45 + i * 2], [top + 1.6, top + 2.9], [0, 0.18], sandstone);
  }
  ledge(b, beam, top + 3, 0.8, 0.9, sandstone);
  b.box([-27, 27], [top + 3.8, top + 6.6], [-depth + 1.8, -1.8], light);
  b.box([-15.6, 15.6], [top + 6.6, top + 7.2], [-depth + 2.2, -2.2], sandstone);
  b.box([-10.4, 10.4], [top + 7.2, top + 8.6], [-depth + 2.6, -2.6], sandstone);
  b.box([-6.4, 6.4], [top + 8.6, height], [-depth + 2.4, -2.4], light);
  // Reliefs on the attic.
  for (let i = 0; i < 9; i++) {
    b.block(
      frame(-24, 0, -1.8),
      [i * 5.4, i * 5.4 + 4.4],
      [top + 4.4, top + 6],
      [0, 0.12],
      sandstone,
    );
  }
  // The low halls at both sides.
  for (const s of [-1, 1]) {
    const x: P2 = s < 0 ? [-half, -28.2] : [28.2, half];
    b.box(x, [0, 8], [-depth + 2, -2], light, P.zinc);
  }
}

function horse(b: Builder, x: number): void {
  const leg = (z: number, lift: number): void => {
    b.strut([x, 3.2, z], [x, 1.1 + lift, z + 0.9 * lift], 0.34, patina);
  };
  b.box([x - 0.45, x + 0.45], [2.9, 4.2], [-3.4, -0.9], patina);
  b.strut([x, 3.9, -1.2], [x, 5.7, -0.5], 0.7, patina);
  b.strut([x, 5.7, -0.8], [x, 5.3, -0.05], 0.5, patina);
  leg(-1.1, 0.9);
  leg(-1.5, 0);
  leg(-3.1, 0);
  leg(-3.3, 0);
  b.strut([x, 3.9, -3.3], [x, 2.6, -3.9], 0.3, patina);
}

/** Victoria on her chariot, with four horses. */
function quadriga(b: Builder): void {
  b.box([-5, 5], [0, 1.1], [-7.4, -0.3], sandstone);
  for (const x of [-3.6, -1.3, 1.3, 3.6]) {
    horse(b, x);
  }
  for (const x of [-1.6, 1.6]) {
    for (let i = 0; i < 8; i++) {
      const at = (k: number): P3 => {
        const a = (k * Math.PI) / 4;
        return [x, 2.1 + Math.sin(a), -5.6 + Math.cos(a)];
      };
      b.strut(at(i), at(i + 1), 0.24, patina);
    }
  }
  b.box([-1.4, 1.4], [2, 3.6], [-6.4, -4.8], patina);
  b.lathe(
    [0, -5.6],
    [
      [0.85, 3.2],
      [0.5, 5.2],
      [0.6, 6.2],
      [0.25, 6.6],
    ],
    12,
    patina,
  );
  b.box([-0.28, 0.28], [6.6, 7.2], [-5.88, -5.32], patina);
  for (const s of [-1, 1]) {
    b.strut([s * 0.4, 5.9, -5.8], [s * 1.8, 7.3, -6.6], 0.45, patina);
  }
  b.strut([1, 3.4, -5], [1, 8.4, -5], 0.24, patina);
  const cross = frame(1, 7.2, -4.9);
  b.block(cross, [-0.6, 0.6], [0.4, 0.75], [-0.1, 0.1], patina);
  b.block(cross, [-0.5, 0.5], [1.1, 1.7], [-0.1, 0.1], patina);
}

/** The light of what drives through: over the road, and up the walls. */
function passageLight(b: Builder): void {
  b.box([-2.6, 2.6], [0.95, 1.1], [-12.8, -0.2], LAMP);
  for (const s of [-1, 1]) {
    b.box(s < 0 ? [-2.75, -2.6] : [2.6, 2.75], [1, 12.6], [-9.8, -3.2], LAMP);
  }
}

// ---------- the Oberbaumbrücke ----------

function bridge(b: Builder): void {
  const [width, , depth] = MODELS.bridge;
  const half = width / 2;
  const deck = 9;
  // The arch over the water.
  const radius = 8.4;
  const n = b.detailed ? 20 : 8;
  const at = (k: number): P2 => {
    const a = Math.PI - (Math.PI * k) / n;
    return [Math.cos(a) * radius, Math.sin(a) * radius * 0.86];
  };
  for (const [z, side] of [
    [0, 1],
    [-depth, -1],
  ] as const) {
    for (let k = 0; k < n; k++) {
      const [p, q] = side > 0 ? [at(k), at(k + 1)] : [at(k + 1), at(k)];
      b.quad(
        [
          [p[0], p[1], z],
          [q[0], q[1], z],
          [q[0], deck, z],
          [p[0], deck, z],
        ],
        brick,
      );
    }
  }
  for (let k = 0; k < n; k++) {
    const [p, q] = [at(k), at(k + 1)];
    b.quad(
      [
        [p[0], p[1], 0],
        [p[0], p[1], -depth],
        [q[0], q[1], -depth],
        [q[0], q[1], 0],
      ],
      stone,
    );
  }
  for (const s of [-1, 1]) {
    b.box(s < 0 ? [-half, -radius] : [radius, half], [0, deck], [-depth, 0], brick);
    // The foot of a pillar, pointed against the stream.
    b.lathe(
      [s * 11, -depth / 2],
      [
        [3.4, 0],
        [3.4, 2.6],
        [2.4, 3.4],
      ],
      6,
      stone,
    );
  }
  b.box([-half, half], [deck, deck + 0.7], [-depth, 0], stone);
  // The arcade that carries the railway, open in both directions.
  const y0 = deck + 0.7;
  const y1 = ARCHES_Y + 5.4;
  for (const x of [-8.5, -5.1, -1.7, 1.7, 5.1, 8.5]) {
    b.box([x - 0.42, x + 0.42], [y0, y1], [-9, -4], brick);
  }
  b.box([-half + 4, half - 4], [y1 - 1.2, y1], [-9.3, -3.7], brick);
  b.box([-half + 4, half - 4], [y1, y1 + 0.6], [-9.7, -3.3], stone);
  for (const x of ARCHES) {
    b.box([x - 1.3, x + 1.3], [y0, ARCHES_Y - 0.4], [-8.6, -4.4], glazed);
  }
  // Two towers with pointed helmets, not quite the same, as in Berlin.
  for (const s of [-1, 1]) {
    const x = s * 11.2;
    const z = -6.5;
    b.box([x - 2.2, x + 2.2], [y0, 22], [z - 2.2, z + 2.2], brick);
    b.box([x - 2.7, x + 2.7], [22, 24.4], [z - 2.7, z + 2.7], brick);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const f = frame(x + Math.sin(a) * 2.7, 24.4, z + Math.cos(a) * 2.7, a);
      for (const u of [-2.2, -0.45, 1.3]) {
        b.block(f, [u, u + 0.9], [0, 1.1], [-0.7, 0], brick);
      }
      const low = frame(x + Math.sin(a) * 2.2, y0, z + Math.cos(a) * 2.2, a);
      b.face(low, -0.5, 0.5, 4, 8, 0.04, dark);
      b.face(low, -0.5, 0.5, 9.4, 11, 0.04, s < 0 ? glazed : dark);
    }
    b.lathe(
      [x, z],
      [
        [2.5, 24.4],
        [s < 0 ? 1.9 : 2.2, 26.4],
        [0.15, s < 0 ? 33 : 32],
      ],
      8,
      s < 0 ? P.tile : P.copper,
      Math.PI / 8,
      8,
    );
  }
}

/** What carries the street from bank to bank. */
function viaduct(b: Builder): void {
  const half = MODELS.viaduct[0] / 2;
  b.box([-half, half], [7.6, 9.2], [-5.6, -0.4], brick, stone);
  for (let i = 0; i < 7; i++) {
    const x = -half + 1.5 + (i * (2 * half - 3)) / 6;
    b.box([x - 1.2, x + 1.2], [0, 7.6], [-5.4, -0.6], brick);
  }
}

function bridgeLight(b: Builder): void {
  b.box([-1.15, 1.15], [0, 3.9], [-7.2, -5.8], LAMP);
}

function bridgeFlag(b: Builder): void {
  b.box([-1.7, -1.45], [0, 6], [-0.35, -0.1], P.iron);
  b.box([-1.45, 1.6], [3.8, 5.8], [-0.3, -0.15], white);
}

function antenna(b: Builder): void {
  b.box([-2.9, 2.9], [0, 1.2], [-1.8, -0.2], P.steel);
  b.box([-2.7, 2.7], [1.2, 7.6], [-1.5, -1.2], dark);
  b.box([-0.12, 0.12], [7.6, 9], [-1.5, -1.2], P.iron);
}

// ---------- outside ----------

/** A small temple, like the two houses beside the gate. */
function tollHouse(b: Builder): void {
  b.box([-3.8, 3.8], [0, 0.5], [-7.8, -0.2], stone);
  b.box([-3, 3], [0.5, 5], [-7, -2], light);
  for (const x of [-3, -1, 1, 3]) {
    b.lathe(
      [x, -1],
      [
        [0.42, 0.5],
        [0.34, 5],
      ],
      12,
      sandstone,
    );
  }
  b.box([-3.6, 3.6], [5, 5.7], [-7.4, -0.4], sandstone);
  const f = frame(0, 5.7, -0.4);
  for (const s of [-1, 1]) {
    const edge: readonly [P3, P3, P3, P3] =
      s > 0
        ? [
            [3.7, 5.7, -0.3],
            [3.7, 5.7, -7.5],
            [0, 7.7, -7.5],
            [0, 7.7, -0.3],
          ]
        : [
            [-3.7, 5.7, -7.5],
            [-3.7, 5.7, -0.3],
            [0, 7.7, -0.3],
            [0, 7.7, -7.5],
          ];
    b.quad(edge, P.zinc);
  }
  b.quad(
    [
      [-3.6, 5.7, -0.4],
      [3.6, 5.7, -0.4],
      [0, 7.6, -0.4],
      [0, 7.6, -0.4],
    ],
    light,
  );
  b.face(frame(0, 0.5, -2), -0.7, 0.7, 0, 2.8, 0.04, wood);
  b.face(f, -0.4, 0.4, 0.4, 1, 0.03, dark);
}

const bar =
  (isUp: boolean): LandmarkBuild['build'] =>
  (b) => {
    b.box([-4.4, -3.6], [0, 2.2], [-0.9, -0.1], P.steel);
    for (let i = 0; i < 6; i++) {
      const [from, to] = [i * 1.35, (i + 1) * 1.35];
      const m = i % 2 === 0 ? white : dark;
      const slope = isUp ? 0.82 : 0;
      const flat = isUp ? 0.57 : 1;
      b.strut(
        [-4 + from * flat, 1.9 + from * slope, -0.5],
        [-4 + to * flat, 1.9 + to * slope, -0.5],
        0.45,
        m,
      );
    }
  };

function tent(b: Builder): void {
  b.lathe(
    [0, -3.5],
    [
      [3.2, 0],
      [2.9, 2.6],
    ],
    8,
    cloth,
    Math.PI / 8,
    8,
  );
  b.lathe(
    [0, -3.5],
    [
      [3.3, 2.5],
      [0.15, 5],
    ],
    8,
    white,
    Math.PI / 8,
    8,
  );
  b.box([-0.12, 0.12], [4.8, 6], [-3.62, -3.38], P.iron);
  b.face(frame(0, 0, -0.52), -0.8, 0.8, 0.05, 2.2, 0.02, dark);
}

/** The one that knows the way: a cart with a mast. */
function routerCart(b: Builder): void {
  b.box([-3.4, 3.4], [1.2, 4.6], [-5.6, -1.4], cloth, white);
  for (const x of [-2.2, 2.2]) {
    ring(b, [x, 1.2], [0, 1.2], -1.2, dark);
    ring(b, [x, 1.2], [0, 0.5], -1.15, white);
  }
  b.box([-0.2, 0.2], [4.6, 9], [-3.7, -3.3], P.iron);
  for (const y of [6.2, 7.6]) {
    b.box([-1.5, 1.5], [y, y + 0.25], [-3.6, -3.4], P.iron);
  }
  b.face(frame(0, 0, -1.38), -2.4, 2.4, 2.2, 3.8, 0, dark);
}

// ---------- inside ----------

function doorway(b: Builder): void {
  b.box([-2.4, 2.4], [0, 0.4], [-2.9, -0.1], stone);
  for (const s of [-1, 1]) {
    b.box(s < 0 ? [-2.3, -1.5] : [1.5, 2.3], [0.4, 6], [-2.2, -0.8], light);
  }
  b.box([-2.3, 2.3], [5.4, 6.2], [-2.2, -0.8], light);
  b.box([-2.5, 2.5], [6.2, 6.6], [-2.4, -0.6], sandstone);
  b.box([-1.6, 1.6], [6.6, 7.3], [-2, -1], light);
}

function doorShut(b: Builder): void {
  b.box([-1.5, 1.5], [0.4, 5.4], [-1.7, -1.4], white);
  const f = frame(0, 0, -1.4);
  for (const u of [-1.1, 0.2]) {
    b.block(f, [u, u + 0.9], [0.9, 2.6], [0, 0.1], white);
    b.block(f, [u, u + 0.9], [3, 4.9], [0, 0.1], white);
  }
}

function doorOpen(b: Builder): void {
  b.box([-1.5, 1.5], [0.4, 5.4], [-1.9, -1.8], LAMP);
  b.box([1.35, 1.5], [0.4, 5.4], [-1.7, -0.05], LAMP);
  b.box([-1.5, 1.5], [0.4, 0.5], [-1.7, -0.1], LAMP);
}

function van(b: Builder): void {
  b.box([-4, 4], [0.7, 1.3], [-3.5, -0.3], P.steel);
  b.box([-4, -1.6], [1.3, 3.8], [-3.5, -0.3], white);
  b.face(frame(-4.01, 0, -3.3, -Math.PI / 2), 0.2, 2.6, 2.2, 3.5, 0, dark);
  for (const [z, angle] of [
    [-0.28, 0],
    [-3.52, Math.PI],
  ] as const) {
    const f = frame(-2.8, 0, z, angle);
    b.face(f, -0.8, 0.8, 2.2, 3.4, 0, dark);
  }
  for (const x of [-2.8, 2.4]) {
    b.box([x - 0.65, x + 0.65], [0, 1.2], [-3.6, -0.2], dark);
  }
}

function stall(b: Builder): void {
  for (const x of [-2.6, 2.35]) {
    for (const z of [-4.9, -0.7]) {
      b.box([x, x + 0.25], [0, z < -2 ? 4.4 : 3.6], [z, z + 0.25], P.iron);
    }
  }
  b.box([-2.5, 2.5], [0, 1.7], [-3.2, -1.4], wood);
  const goods = ['#c9452f', '#d9a02f', '#6d9a3f', '#c96f8f'];
  goods.forEach((color, i) => {
    const x = -2.2 + i * 1.15;
    b.box([x, x + 0.95], [1.7, 2.1], [-3, -1.6], paint(Surface.Paint, color));
  });
}

function awning(b: Builder): void {
  b.sweep(
    [-3, 3],
    [
      [-0.2, 3],
      [-0.25, 3.6],
      [-5.2, 4.7],
      [-5.2, 4.4],
      [-0.3, 3.3],
    ],
    [cloth],
    cloth,
  );
}

function gateSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.gateSite;
  const half = width / 2;
  const { x: rx, z: rz } = RIVER;
  const level = PLINTH - 1.4;
  // The ground around the river, and the water in it.
  b.box([-half, half], [0, PLINTH], [rz[1], 0], plaza);
  b.box([-half, half], [0, PLINTH], [-depth, rz[0]], inside);
  b.box([-half, rx[0]], [0, PLINTH], [rz[0], rz[1]], plaza);
  b.box([rx[1], half], [0, PLINTH], [rz[0], rz[1]], quay);
  b.box(rx, [0, level], rz, water);
  // The avenue through the gate, and the street behind it.
  b.box([-34, -24], [PLINTH, PLINTH + 0.12], [-80, -0.1], asphalt);
  for (const z of [-117, -127]) {
    b.box([-half + 0.5, half - 0.5], [PLINTH, PLINTH + 0.1], [z - 4.4, z + 4.4], asphalt);
  }
  for (let i = 0; i < 4; i++) {
    for (const x of [-37, -21.5]) {
      if (i !== 2) {
        tree(b, r, x, -6 - i * 11, 7 + r() * 1.5, PLINTH);
      }
    }
  }
  // Lamps with two arms along the avenue.
  for (const z of [-12, -30]) {
    b.box([-39.6, -39.4], [PLINTH, PLINTH + 6], [z - 0.1, z + 0.1], P.iron);
    const y = PLINTH + 5.6;
    b.box([-40.4, -38.6], [y, y + 0.2], [z - 0.1, z + 0.1], P.iron);
  }
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  gateSite: { build: gateSite },
  brandenburg: { build: brandenburg },
  quadriga: { build: quadriga },
  passageLight: { build: passageLight },
  bridge: { build: bridge },
  viaduct: { build: viaduct },
  bridgeLight: { build: bridgeLight },
  bridgeFlag: { build: bridgeFlag },
  antenna: { build: antenna },
  signalBar: {
    build: (b) => {
      b.box([-0.4, 0.4], [0, 6], [-0.7, -0.1], LAMP);
    },
  },
  tollHouse: { build: tollHouse },
  tollBar: { build: bar(false) },
  tollBarOpen: { build: bar(true) },
  tent: { build: tent },
  routerCart: { build: routerCart },
  doorway: { build: doorway },
  doorShut: { build: doorShut },
  doorOpen: { build: doorOpen },
  van: { build: van },
  cargo: {
    build: (b) => {
      b.box([-2.6, 2.6], [0, 5], [-3.3, -0.1], cloth);
    },
  },
  stall: { build: stall },
  awning: { build: awning },
  gateHut: {
    build: (b) => {
      b.box([-2.8, 2.8], [0, 3.8], [-5.8, -0.2], light, P.zinc);
    },
  },
};
