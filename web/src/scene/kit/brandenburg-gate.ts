import { ARCHES, ARCHES_Y, MODELS, PARKING, RIVER, ROAD } from '../../layout/brandenburg-gate';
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
import { tree } from './park';
import { LAMP, ledge, P, storeys, type Grid, type LandmarkBuild } from './parts';

// The Brandenburg Gate with its Quadriga, the Oberbaumbrücke, the painted wall in front of them, and a market hall. Which model means what is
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
const dark = paint(Surface.Paint, '#1c1d1f');
const concrete = paint(Surface.Plaster, '#a9a69e');
/** The colors of the paintings. They mean nothing, so the red of the gaps is a light and not a color here. */
const PAINT = {
  red: paint(Surface.Paint, '#c8503f'),
  orange: paint(Surface.Paint, '#dd8b3d'),
  yellow: paint(Surface.Paint, '#e6c04a'),
  green: paint(Surface.Paint, '#4f9a62'),
  sky: paint(Surface.Paint, '#7fb7d1'),
  blue: paint(Surface.Paint, '#2f6fa8'),
  violet: paint(Surface.Paint, '#6d4f91'),
  white: paint(Surface.Paint, '#e9e4d6'),
  night: paint(Surface.Paint, '#232a3d'),
} as const;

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

// ---------- the wall ----------

const [PANEL_WIDE, PANEL_HIGH] = MODELS.muralSun;
/** Up to where it is painted. A round pipe lies on top, so that nobody finds a hold. */
const PAINTED = PANEL_HIGH - 0.6;
const HALF = PANEL_WIDE / 2;

function panel(b: Builder, [x0, x1]: P2, [y0, y1]: P2 = [0, PAINTED]): void {
  b.box([x0, x1], [y0, y1], [-1.1, -0.5], concrete);
}

function pipe(b: Builder, [x0, x1]: P2): void {
  const n = b.detailed ? 10 : 6;
  const profile = Array.from({ length: n + 1 }, (_, k): P2 => {
    const a = (2 * Math.PI * k) / n;
    return [-0.8 + Math.sin(a) * 0.55, PAINTED + 0.05 + Math.cos(a) * 0.5];
  });
  b.sweep([x0, x1], [...profile].reverse(), [concrete], concrete);
}

type Painting = (face: (u: P2, v: P2, m: Paint, layer?: number) => void, b: Builder) => void;

/** A segment with a painting on both sides. `d` keeps its layers apart. */
const mural =
  (ground: Paint, draw: Painting): LandmarkBuild['build'] =>
  (b) => {
    panel(b, [-HALF, HALF]);
    pipe(b, [-HALF, HALF]);
    for (const f of [frame(0, 0, -0.5), frame(0, 0, -1.1, Math.PI)]) {
      b.face(f, -HALF, HALF, 0.25, PAINTED, 0.01, ground);
      draw((u, v, m, layer = 1) => {
        b.face(f, u[0], u[1], v[0], v[1], 0.01 + layer * 0.015, m);
      }, b);
    }
  };

/** A disk out of strips, because everything on the wall is flat on it. */
function dot(
  face: Parameters<Painting>[0],
  [x, y]: P2,
  radius: number,
  m: Paint,
  layer: number,
  coarse: boolean,
): void {
  const n = coarse ? 6 : 14;
  for (let i = 0; i < n; i++) {
    const [low, high] = [-1 + (2 * i) / n, -1 + (2 * (i + 1)) / n];
    const wide = Math.sqrt(1 - ((low + high) / 2) ** 2) * radius;
    face([x - wide, x + wide], [y + low * radius, y + high * radius], m, layer);
  }
}

const sun = mural(PAINT.sky, (face, b) => {
  for (let i = 0; i < 13; i++) {
    const a = (Math.PI * (i + 0.5)) / 13;
    // Rays, as steps of small squares.
    for (let k = 0; k < 6; k++) {
      const r = 1.7 + k * 0.42;
      const [x, y] = [Math.cos(a) * r, 1.6 + Math.sin(a) * r];
      if (y < PAINTED - 0.3 && Math.abs(x) < HALF - 0.3) {
        face([x - 0.17, x + 0.17], [y - 0.17, y + 0.17], i % 2 === 0 ? PAINT.red : PAINT.yellow);
      }
    }
  }
  dot(face, [0, 1.7], 1.35, PAINT.yellow, 2, !b.detailed);
  face([-HALF, HALF], [0.25, 0.8], PAINT.green, 3);
});
const stripes = mural(PAINT.white, (face) => {
  const colors = [PAINT.red, PAINT.orange, PAINT.yellow, PAINT.green, PAINT.blue, PAINT.violet];
  const wide = PANEL_WIDE / 13;
  for (let i = 0; i < 13; i++) {
    const m = colors[i % colors.length];
    const high = 0.6 + (PAINTED - 0.9) * (0.45 + 0.5 * Math.abs(Math.sin(i * 0.9)));
    if (m !== undefined) {
      face([-HALF + i * wide, -HALF + (i + 0.86) * wide], [0.25, high], m);
    }
  }
});
const dots = mural(PAINT.violet, (face, b) => {
  const colors = [PAINT.yellow, PAINT.sky, PAINT.orange, PAINT.white, PAINT.red];
  for (const [i, [x, y, r]] of (
    [
      [-2.3, 1.5, 0.8],
      [-0.7, 3.3, 1.05],
      [0.5, 1.2, 0.7],
      [2.1, 2.5, 0.95],
      [-2.5, 3.7, 0.55],
    ] as const
  ).entries()) {
    dot(face, [x, y], r, colors[i] ?? PAINT.white, 1, !b.detailed);
    dot(face, [x, y], r * 0.5, colors[(i + 2) % 5] ?? PAINT.red, 2, !b.detailed);
  }
});
const skyline = mural(PAINT.orange, (face, b) => {
  const heights = [1.4, 2.2, 1.7, 2.7, 1.5, 2.4, 1.2, 1.9, 2.6, 1.6];
  const wide = PANEL_WIDE / heights.length;
  heights.forEach((high, i) => {
    face([-HALF + i * wide, -HALF + (i + 0.94) * wide], [0.25, high], PAINT.night);
    face(
      [-HALF + (i + 0.3) * wide, -HALF + (i + 0.6) * wide],
      [high - 0.6, high - 0.3],
      PAINT.yellow,
      2,
    );
  });
  face([0.95, 1.05], [0.25, 4.5], PAINT.night);
  dot(face, [1, 3.4], 0.36, PAINT.night, 2, !b.detailed);
});
const waves = mural(PAINT.sky, (face) => {
  const colors = [PAINT.white, PAINT.blue, PAINT.green, PAINT.night];
  const n = 26;
  colors.forEach((m, layer) => {
    for (let i = 0; i < n; i++) {
      const high = 3.9 - layer * 0.95 + 0.38 * Math.sin((i / n) * Math.PI * 4 + layer * 1.3);
      face(
        [-HALF + (i * PANEL_WIDE) / n, -HALF + ((i + 1) * PANEL_WIDE) / n],
        [0.25, high],
        m,
        layer + 1,
      );
    }
  });
});

/** What is left of a segment that somebody has opened. */
function wallGap(b: Builder): void {
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const [from, to] = [HALF - 0.35 * i - 0.36, HALF - 0.35 * i];
      panel(b, s < 0 ? [-to, -from] : [from, to], [0, PAINTED * (1 - i * 0.2)]);
    }
    const x = s * (HALF - 1.75);
    b.box([x - 0.16, x + 0.16], [0, 3.6], [-0.95, -0.65], P.iron);
  }
}
/** A red lamp at both sides, and its light on the ground between them. */
function gapLight(b: Builder): void {
  for (const s of [-1, 1]) {
    const x = s * (HALF - 1.75);
    b.box([x - 0.42, x + 0.42], [3.6, 4.4], [-1.2, -0.4], LAMP);
  }
  b.box([-HALF + 1.6, HALF - 1.6], [0.1, 0.22], [-1.5, -0.1], LAMP);
}

// ---------- behind the gate ----------

/** Its front looks to +z, which is ahead on its way. */
function van(b: Builder): void {
  const [wide, high, long] = MODELS.van;
  const half = wide / 2 - 0.2;
  b.box([-half, half], [0.7, 1.1], [-long + 0.2, -0.2], P.steel);
  // The box in the back, and the cab with its sloping window.
  b.box([-half, half], [1.1, high - 0.1], [-long + 0.2, -3], white);
  b.box([-half, half], [1.1, 2.4], [-3, -0.3], white);
  b.quad(
    [
      [-half, 2.4, -0.7],
      [half, 2.4, -0.7],
      [half, high - 0.3, -2.2],
      [-half, high - 0.3, -2.2],
    ],
    dark,
  );
  b.box([-half, half], [2.4, high - 0.3], [-3, -2.2], white);
  for (const s of [-1, 1]) {
    const f = frame(s * half, 0, s < 0 ? -2.9 : -1, (s * Math.PI) / 2);
    b.face(f, 0.1, 1.8, 2.4, high - 0.7, 0.02, dark);
    // A colored band along the side, so that a van can be told from a house.
    const side = frame(s * half, 0, s < 0 ? -long + 0.3 : -3.1, (s * Math.PI) / 2);
    b.face(side, 0, long - 3.4, 1.8, 2.5, 0.02, PAINT.blue);
    b.box(
      s < 0 ? [-half, -half + 0.6] : [half - 0.6, half],
      [1.5, 1.9],
      [-0.35, -0.22],
      PAINT.yellow,
    );
    for (const z of [-1.7, -long + 1.9]) {
      b.box(
        s < 0 ? [-half - 0.1, -half + 0.4] : [half - 0.4, half + 0.1],
        [0, 1.4],
        [z - 0.7, z + 0.7],
        dark,
      );
    }
  }
}

const HALL_WINDOWS: Grid = {
  bay: 5,
  share: 0.62,
  sill: 1.4,
  head: 1.1,
  arch: 'round',
  fill: 'grid',
  columns: 4,
  rows: 5,
};

/** A market hall as they stand in Moabit and Kreuzberg: brick, a high nave with a band of glass, and a portal. */
function marketHall(b: Builder): void {
  const [width, , depth] = MODELS.marketHall;
  const half = width / 2 - 0.8;
  const low = { x: [-half, half] as P2, z: [-depth + 0.8, -2] as P2 };
  storeys(b, { ...low, y: 0, floors: 1, floor: 8 }, HALL_WINDOWS, brick);
  ledge(b, low, 8, 0.5, 0.4, stone, P.zinc);
  const nave = { x: [-half + 3, half - 3] as P2, z: [-depth + 8, -9] as P2 };
  storeys(
    b,
    { ...nave, y: 8.5, floors: 1, floor: 4.5 },
    { bay: 2.4, share: 0.86, sill: 0.5, head: 0.4, fill: 'modern', depth: 0.12 },
    glazed,
  );
  const [back, front] = nave.z;
  b.sweep(
    [nave.x[0] - 0.6, nave.x[1] + 0.6],
    [
      [front + 0.6, 13],
      [(front + back) / 2, 18.6],
      [back - 0.6, 13],
    ],
    [P.tile],
    brick,
  );
  // The portal: a gable in steps around one large arch.
  b.wall(
    frame(-7, 0, -0.9),
    [0, 14],
    [0, 11],
    [
      {
        u0: 3,
        u1: 11,
        v0: 0,
        v1: 9.4,
        arch: 'round',
        fill: 'grid',
        columns: 6,
        rows: 7,
        depth: 0.6,
      },
    ],
    brick,
  );
  b.box([-7, 7], [0, 11], [-6, -1.6], brick);
  for (const s of [-1, 1]) {
    b.box(s < 0 ? [-7.6, -5.8] : [5.8, 7.6], [0, 12.4], [-6, -0.6], brick, stone);
  }
  for (const [i, out] of [5, 3.4, 1.8].entries()) {
    b.box([-out, out], [11 + i * 1.3, 12.3 + i * 1.3], [-3, -0.9], brick, stone);
  }
}

function gateSite(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.gateSite;
  const half = width / 2;
  const { x: rx, z: rz } = RIVER;
  // Above the lawn that goes on below all plots.
  const level = PLINTH - 0.35;
  // The ground around the river, and the water in it.
  b.box([-half, half], [0, PLINTH], [rz[1], 0], plaza);
  b.box([-half, half], [0, PLINTH], [-depth, rz[0]], inside);
  b.box([-half, rx[0]], [0, PLINTH], [rz[0], rz[1]], plaza);
  b.box([rx[1], half], [0, PLINTH], [rz[0], rz[1]], quay);
  b.box(rx, [0, level], rz, water);
  // The way of the vans: around the gate, and behind it to their parking spaces.
  const { out, back, front, behind, west, east } = ROAD;
  const [first, second] = PARKING.rows;
  const [top, wide] = [PLINTH + 0.1, 2.6];
  const lane = (x: P2, z: P2, lift = 0): void => {
    b.box(x, [PLINTH, top + lift], z, asphalt);
  };
  lane([back - wide, out + wide], [front - wide, front + wide]);
  lane([out - wide, out + wide], [behind[0], front], 0.02);
  lane([back - wide, back + wide], [behind[1], front], 0.02);
  lane([west - wide, east + wide], [behind[1] - wide, behind[0] + wide], 0.04);
  lane([west - wide, east + wide], [-108.6, -103.4], 0.04);
  lane([west - wide, east + wide], [-86.6, -77.4], 0.04);
  for (const x of [west, east]) {
    lane([x - wide, x + wide], [-108.6, behind[0]], 0.02);
  }
  const [x0, x1] = PARKING.x;
  for (let i = 0; i <= 14; i++) {
    const x = x0 + (i * (x1 - x0)) / 14;
    for (const z of [first ?? 0, second ?? 0]) {
      b.box([x - 0.1, x + 0.1], [PLINTH, PLINTH + 0.08], [z - 4.6, z + 4.6], white);
    }
  }
  for (const [x, z] of [
    [-60, -18],
    [-50, -26],
    [-8, -18],
    [2, -28],
    [61, -18],
    [48, -20],
    [35, -18],
    [22, -20],
  ] as const) {
    tree(b, r, x, z, 7 + r() * 1.5, PLINTH);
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
  muralSun: { build: sun },
  muralStripes: { build: stripes },
  muralDots: { build: dots },
  muralSkyline: { build: skyline },
  muralWaves: { build: waves },
  wallGap: { build: wallGap },
  gapLight: { build: gapLight },
  van: { build: van },
  marketHall: { build: marketHall },
};
