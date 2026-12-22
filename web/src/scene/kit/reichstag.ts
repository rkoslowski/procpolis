import { MODELS, PLINTH, RIBS, type LandmarkModel } from '../../layout/reichstag';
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
import { balustrade, ledge, P, storeys, type Block, type Grid } from './parts';

// The Reichstag and what stands around it. Which model means what is decided in layout/reichstag.ts, which also
// has their sizes. In meters: x from the middle, the front at z = 0.

const sandstone = paint(Surface.Stone, '#a89a80');
const light = paint(Surface.Stone, '#b9ac92');
const rustic = paint(Surface.Rustic, '#978970');
const dark = paint(Surface.Paint, '#1c1a18');
const white = paint(Surface.Paint, '#e4e6e6');
const steel = paint(Surface.Metal, '#c3c9cc');
const concrete = paint(Surface.Plaster, '#c3bbab');

// ---------- the house ----------

const BASE: Grid = { bay: 5.6, share: 0.36, sill: 2.4, head: 1.6, fill: 'box', depth: 0.6 };
const PIERS = { width: 1.2, out: 0.8, paint: light };
/** The main floor: tall round windows between half columns. */
const MAIN: Grid = {
  bay: 5.6,
  share: 0.42,
  sill: 1.6,
  head: 1.4,
  arch: 'round',
  fill: 'box',
  depth: 0.7,
  pier: PIERS,
};
const UPPER: Grid = {
  bay: 5.6,
  share: 0.34,
  sill: 0.9,
  head: 1.1,
  fill: 'box',
  depth: 0.6,
  pier: PIERS,
};

/** The walls of a wing, up to the main cornice. */
function wing(b: Builder, block: Pick<Block, 'x' | 'z'>, skipFront = false): void {
  storeys(b, { ...block, y: 0, floors: 1, floor: 7 }, BASE, rustic, skipFront);
  storeys(b, { ...block, y: 7, floors: 1, floor: 10 }, MAIN, sandstone, skipFront);
  storeys(b, { ...block, y: 17, floors: 1, floor: 5.4 }, UPPER, sandstone, skipFront);
}
function crownOf(b: Builder, block: Pick<Block, 'x' | 'z'>): void {
  ledge(b, block, 6.9, 0.5, 0.9, light);
  ledge(b, block, 22.4, 1.2, 1, light);
  ledge(b, block, 23.6, 0.7, 1.5, light, P.roofing);
  balustrade(b, block, 24.3, light);
}

const BODY = { x: [-62, 62], z: [-104, -20] } as const;

function parliament(b: Builder, r: Random): void {
  wing(b, BODY, true);
  for (const x of [
    [-62, -19],
    [19, 62],
  ] as const) {
    // Only the front of these is seen.
    wing(b, { x, z: [-22, -20] });
  }
  crownOf(b, BODY);
  portico(b);
  for (const x of [-57, 57]) {
    for (const z of [-26.75, -97.25]) {
      cornerTower(b, x, z);
    }
  }
  // The roof: glass over the courtyards, and the platform of the dome.
  const glazed: Grid = {
    bay: 3,
    share: 0.9,
    sill: 0.1,
    head: 0.1,
    fill: 'grid',
    columns: 2,
    rows: 1,
    depth: 0.1,
  };
  for (const s of [-1, 1]) {
    const x: P2 = s < 0 ? [-46, -27] : [27, 46];
    storeys(b, { x, z: [-88, -36], y: 24.3, floors: 1, floor: 1.4 }, glazed, steel);
    b.box(x, [25.7, 25.9], [-88, -36], paint(Surface.Pane, '#5c6c76'));
    for (let z = -86; b.detailed && z < -36; z += 4) {
      b.box(x, [25.9, 26.02], [z - 0.12, z + 0.12], white);
    }
  }
  b.box([-23, 23], [24.3, 26], [-85, -39], light, P.path);
  for (let i = 0; i < 6; i++) {
    const x = -20 + i * 8;
    b.box([x - 1.2, x + 1.2], [24.3, 25.6 + r()], [-98, -95], P.zinc);
  }
}

/** The steps, six columns and the gable. Behind them are the doors. */
function portico(b: Builder): void {
  for (let i = 0; i < 8; i++) {
    b.box([-21, 21], [i * 0.5, (i + 1) * 0.5], [-9 - 1, -1 - i], light);
  }
  for (const x of [-22, 22]) {
    b.box([x - 1.2, x + 1.2], [0, 4.6], [-20, -0.6], rustic, light);
    b.lathe(
      [x, -2],
      [
        [0.35, 4.6],
        [0.2, 5.4],
        [0.12, 8.4],
        [0.6, 8.8],
        [0.5, 9.6],
        [0, 9.9],
      ],
      10,
      P.iron,
    );
  }
  b.box([-21, 21], [0, 4], [-20, -9], rustic, P.path);
  const wall = frame(-19, 0, -20);
  b.wall(wall, [0, 38], [4, 22.4], [], sandstone);
  // Dark behind the doors, until someone goes through.
  for (let i = 0; i < 12; i++) {
    const u = 19 + (i - 5.5) * 2.7;
    b.block(wall, [u - 1.25, u + 1.25], [4, 11.6], [0, 0.12], light);
    b.face(wall, u - 1.1, u + 1.1, 4.1, 11.4, 0.15, dark);
    b.block(wall, [u - 1.35, u + 1.35], [11.6, 12.1], [0, 0.35], light);
  }
  for (let i = 0; i < 6; i++) {
    const x = -16.5 + i * 6.6;
    b.box([x - 1.5, x + 1.5], [4, 4.7], [-12.5, -9.5], light);
    b.lathe(
      [x, -11],
      [
        [1.35, 4.7],
        [1.35, 5],
        [1.15, 5.3],
        [1.12, 10],
        [0.95, 17.8],
        [1.05, 18],
        [1.5, 19.4],
      ],
      18,
      sandstone,
    );
    b.box([x - 1.6, x + 1.6], [19.4, 19.9], [-12.6, -9.4], light);
  }
  b.box([-19, 19], [19.9, 22.4], [-20, -9.4], light);
  b.box([-19.8, 19.8], [22.4, 23.6], [-20, -8.6], light);
  // The gable: a triangle in front, and a roof behind it that ends at the platform.
  const eaves = 23.6;
  const top = 30;
  const z = -9.2;
  const point = (x: number, y: number, at: number): P3 => [x, y, at];
  b.quad(
    [point(-19, eaves, z), point(19, eaves, z), point(0, top, z), point(0, top, z)],
    sandstone,
  );
  const edge = -8.4;
  const end = -30;
  b.quad(
    [
      point(-20.2, eaves, edge),
      point(0, top + 0.4, edge),
      point(0, top + 0.4, end),
      point(-20.2, eaves, end),
    ],
    P.zinc,
  );
  b.quad(
    [
      point(0, top + 0.4, edge),
      point(20.2, eaves, edge),
      point(20.2, eaves, end),
      point(0, top + 0.4, end),
    ],
    P.zinc,
  );
  b.trim(
    frame(0, 0, z),
    [
      [-19.6, eaves],
      [0, top - 0.3],
      [19.6, eaves],
    ],
    0.7,
    [0, 0.9],
    light,
  );
  if (b.detailed) {
    // The figures in the gable, as far as they can be told from the street.
    for (let i = -6; i <= 6; i++) {
      const high = (1 - Math.abs(i) / 7.4) * 4.6;
      b.lathe(
        [i * 2.1, z + 0.1],
        [
          [0.5, eaves],
          [0.62, eaves + high * 0.45],
          [0.42, eaves + high * 0.75],
          [0.3, eaves + high * 0.86],
          [0, eaves + high],
        ],
        7,
        light,
      );
    }
  }
}

/** One of the four towers. Real ones differ a little; these don't. */
function cornerTower(b: Builder, x: number, z: number): void {
  const half = 7.4;
  const block = { x: [x - half, x + half], z: [z - half, z + half] } as const;
  wing(b, block);
  crownOf(b, block);
  const attic = {
    x: [x - half + 0.6, x + half - 0.6],
    z: [z - half + 0.6, z + half - 0.6],
  } as const;
  storeys(
    b,
    { ...attic, y: 24.3, floors: 1, floor: 9.7 },
    { ...MAIN, bay: 4.6, sill: 2.2, head: 1.8, pier: { width: 1, out: 0.6, paint: light } },
    sandstone,
  );
  ledge(b, attic, 34, 1, 0.9, light, P.roofing);
  balustrade(b, attic, 35, light);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const at: P2 = [x + sx * (half - 1), z + sz * (half - 1)];
      b.box([at[0] - 0.9, at[0] + 0.9], [35, 37], [at[1] - 0.9, at[1] + 0.9], light);
      b.lathe(
        at,
        [
          [0.6, 37],
          [0.7, 37.8],
          [0.35, 38.8],
          [0.32, 39.4],
          [0, 39.8],
        ],
        8,
        light,
      );
    }
  }
}

// ---------- the dome ----------

const LEVELS = 17;
/** The outline of the dome: almost half an ellipse, open at the top. Radius and height at a share of the way. */
function shell(share: number, more = 0): P2 {
  const a = share * 1.38;
  return [(20 + more) * Math.cos(a), 2 + (24 + more) * Math.sin(a)];
}
/** A point in the middle of the model, at an angle from the front. */
const polar = (angle: number, radius: number, y: number, z: number): P3 => [
  Math.sin(angle) * radius,
  y,
  z + Math.cos(angle) * radius,
];

function dome(b: Builder): void {
  const z = -22;
  b.lathe(
    [0, z],
    [
      [21.4, 0],
      [21.4, 1.6],
      [20.6, 2],
    ],
    48,
    light,
  );
  const levels = b.detailed ? LEVELS : 8;
  for (let i = 0; i < RIBS; i++) {
    const a = (i * 2 * Math.PI) / RIBS;
    for (let k = 0; k < levels; k++) {
      const [r0, y0] = shell(k / levels, 0.12);
      const [r1, y1] = shell((k + 1) / levels, 0.12);
      const half = (r: number): number => 0.24 / Math.max(1, r);
      b.quad(
        [
          polar(a - half(r0), r0, y0, z),
          polar(a + half(r0), r0, y0, z),
          polar(a + half(r1), r1, y1, z),
          polar(a - half(r1), r1, y1, z),
        ],
        white,
      );
      // From inside.
      b.quad(
        [
          polar(a + half(r0), r0, y0, z),
          polar(a - half(r0), r0, y0, z),
          polar(a - half(r1), r1, y1, z),
          polar(a + half(r1), r1, y1, z),
        ],
        white,
      );
    }
    const next = ((i + 1) * 2 * Math.PI) / RIBS;
    for (let k = 1; k <= levels; k++) {
      const [r, y] = shell(k / levels, 0.16);
      b.quad(
        [
          polar(a, r, y - 0.1, z),
          polar(next, r, y - 0.1, z),
          polar(next, r, y + 0.12, z),
          polar(a, r, y + 0.12, z),
        ],
        white,
      );
    }
  }
  // Two ramps wind up to the platform.
  const steps = b.detailed ? 90 : 36;
  for (const start of [0, Math.PI]) {
    for (let i = 0; i < steps; i++) {
      const at = (n: number): readonly [number, number, number] => {
        const share = n / steps;
        const y = 2.4 + share * 14.6;
        const [r] = shell(Math.asin((y - 2) / 24) / 1.38);
        return [start + share * 3.2 * Math.PI, r - 0.5, y];
      };
      const [a0, r0, y0] = at(i);
      const [a1, r1, y1] = at(i + 1);
      b.quad(
        [
          polar(a0, r0, y0, z),
          polar(a1, r1, y1, z),
          polar(a1, r1 - 2, y1, z),
          polar(a0, r0 - 2, y0, z),
        ],
        P.path,
      );
      b.quad(
        [
          polar(a0, r0, y0 - 0.35, z),
          polar(a1, r1, y1 - 0.35, z),
          polar(a1, r1, y1, z),
          polar(a0, r0, y0, z),
        ],
        white,
      );
      b.quad(
        [
          polar(a1, r1 - 2, y1 - 0.35, z),
          polar(a0, r0 - 2, y0 - 0.35, z),
          polar(a0, r0 - 2, y0 + 1, z),
          polar(a1, r1 - 2, y1 + 1, z),
        ],
        white,
      );
    }
  }
  b.lathe(
    [0, z],
    [
      [11.5, 16.7],
      [11.5, 17.1],
      [0, 17.1],
    ],
    32,
    P.path,
  );
}

/** Mirrors that bring daylight into the hall below. */
function cone(b: Builder): void {
  const n = 30;
  const z = -22;
  for (let i = 0; i < n; i++) {
    const a0 = (i * 2 * Math.PI) / n;
    const a1 = ((i + 1) * 2 * Math.PI) / n;
    for (let k = 0; k < 6; k++) {
      const at = (share: number): P2 => [1.3 + 6.4 * share ** 1.6, 2 + 14.7 * share];
      const [r0, y0] = at(k / 6);
      const [r1, y1] = at((k + 1) / 6);
      b.quad(
        [
          polar(a0, r0, y0, z),
          polar(a1, r0, y0, z),
          polar(a1, r1, y1 - 0.12, z),
          polar(a0, r1, y1 - 0.12, z),
        ],
        steel,
      );
    }
  }
}

/** The glass between two ribs, in front. Turned around the dome, it is any of them. */
function pane(m: Paint): (b: Builder) => void {
  return (b) => {
    const half = Math.PI / RIBS;
    for (let k = 0; k < LEVELS; k++) {
      const [r0, y0] = shell(k / LEVELS);
      const [r1, y1] = shell((k + 1) / LEVELS);
      const at = (a: number, r: number, y: number): P3 => polar(a, r, y, -22);
      b.quad([at(-half, r0, y0), at(half, r0, y0), at(half, r1, y1), at(-half, r1, y1)], m);
    }
  };
}

// ---------- the lawn ----------

const LAWN = [
  [-65, -10],
  [10, 65],
] as const;

function site(b: Builder, r: Random): void {
  const [width, , depth] = MODELS.site;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], paint(Surface.Slabs, '#9d978b'));
  for (const x of LAWN) {
    b.box(x, [PLINTH, PLINTH + 0.12], [-82, -12], P.lawn);
    b.box([x[0] - 0.4, x[1] + 0.4], [PLINTH, PLINTH + 0.08], [-82.4, -11.6], light);
  }
  // The offices stand on lawns too, and so does the station behind the house.
  for (const s of [-1, 1]) {
    b.box(
      s < 0 ? [-110, -71] : [71, 110],
      [PLINTH, PLINTH + 0.06],
      [-208, -4],
      paint(Surface.Grass, '#66803d'),
    );
    for (let i = 0; i < 9; i++) {
      tree(b, r, s * (67.6 + r()), -14 - i * 8.2, 9.5 + r() * 3, PLINTH);
    }
  }
  b.box([-66, 9], [PLINTH, PLINTH + 0.06], [-210, -191.5], paint(Surface.Grass, '#66803d'));
}

/** A flag that hangs in the wind, `up` meters above the ground. */
function flagpole(up: number | null, color: string): (b: Builder) => void {
  return (b) => {
    const z = -4.5;
    b.lathe(
      [0, z],
      [
        [0.45, 0],
        [0.45, 0.4],
        [0.16, 0.5],
        [0.09, 15.6],
        [0.2, 15.7],
        [0.2, 15.95],
        [0, 16],
      ],
      8,
      white,
    );
    if (up === null) {
      return;
    }
    const cloth = paint(Surface.Paint, color);
    const n = b.detailed ? 12 : 4;
    const at = (i: number, y: number): P3 => {
      const share = i / n;
      return [0.1 + share * 4.3, y - share * share * 0.5, z + Math.sin(share * 7) * 0.42 * share];
    };
    for (let i = 0; i < n; i++) {
      b.quad([at(i, up), at(i + 1, up), at(i + 1, up + 2.8), at(i, up + 2.8)], cloth);
      b.quad([at(i + 1, up), at(i, up), at(i, up + 2.8), at(i + 1, up + 2.8)], cloth);
    }
  };
}

/** A gate over the way, with a booth: a guard who has to agree. */
function check(b: Builder): void {
  const z = -1.3;
  for (const x of [-5.6, 5.6]) {
    b.box([x - 0.6, x + 0.6], [0, 5], [z - 0.6, z + 0.6], light);
  }
  b.box([-6.4, 6.4], [5, 5.9], [z - 0.8, z + 0.8], light, P.copper);
  b.wall(
    frame(3, 0, z + 0.9),
    [0, 2],
    [0, 2.7],
    [{ u0: 0.25, u1: 1.75, v0: 1.1, v1: 2.3, fill: 'plain', depth: 0.1 }],
    P.green,
  );
  b.box([3, 5], [0, 2.7], [z - 0.9, z + 0.88], P.green, P.zinc);
  b.box([-4.6, 2.6], [1, 1.16], [z - 0.08, z + 0.08], white);
}

function door(b: Builder): void {
  b.box([-1.1, 1.1], [0, 7], [-0.4, 0], paint(Surface.Paint, '#ffd9a0'));
}

/** The barrier of a street that is closed, or opened again. */
function barrier(isOpen: boolean): (b: Builder) => void {
  return (b) => {
    const red = paint(Surface.Paint, '#c33a2c');
    const z = -0.8;
    for (const x of [-2.2, 2.2]) {
      b.box([x - 0.25, x + 0.25], [0, 1.4], [z - 0.25, z + 0.25], P.steel);
    }
    for (let i = 0; i < 6; i++) {
      const m = i % 2 === 0 ? red : white;
      if (isOpen) {
        b.box([-2.35, -2.05], [1.2 + i * 0.78, 1.98 + i * 0.78], [z - 0.45, z - 0.2], m);
      } else {
        b.box([-2.4 + i * 0.8, -1.6 + i * 0.8], [1, 1.45], [z - 0.45, z + 0.45], m);
      }
    }
    if (!isOpen) {
      b.lathe(
        [0, z],
        [
          [0.7, 1.5],
          [0.7, 2.9],
          [0, 2.95],
        ],
        8,
        red,
      );
    }
  };
}

function scaffold(b: Builder): void {
  for (let i = 0; i < 4; i++) {
    const x = -4.4 + i * 2.93;
    for (const z of [-1.9, -0.1]) {
      b.box([x - 0.06, x + 0.06], [0, 24], [z - 0.06, z + 0.06], P.steel);
    }
  }
  for (let y = 2; y < 24; y += 2.4) {
    b.box([-4.5, 4.5], [y, y + 0.12], [-2, 0], paint(Surface.Wood, '#a98a62'));
    b.box([-4.5, 4.5], [y + 1, y + 1.08], [-0.12, 0], P.steel);
  }
}

// ---------- around it ----------

/** An office house like those of the members of parliament: pale concrete, round holes of light, much glass. */
function office(floors: number): (b: Builder) => void {
  return (b) => {
    const [, height] = MODELS[floors === 1 ? 'office1' : floors === 3 ? 'office3' : 'office6'];
    const block = { x: [-2.8, 2.8], z: [-5.8, -0.2] } as const;
    const floor = (height - 0.7) / floors;
    storeys(
      b,
      { ...block, y: 0, floors, floor },
      { bay: 1.9, share: 0.56, sill: 0.5, head: 0.4, fill: 'plain', frame: P.steel, depth: 0.2 },
      concrete,
    );
    ledge(b, block, height - 0.7, 0.3, 0.2, concrete, P.roofing);
    b.box([-1.6, 0.4], [height - 0.4, height], [-4.2, -2], P.zinc);
  };
}

/** A white dome on a tower: the listening station on the Teufelsberg. */
function radome(b: Builder): void {
  const z = -4;
  b.lathe(
    [0, z],
    [
      [2.6, 0],
      [2.4, 4.6],
      [3.2, 4.8],
      [3.2, 5.2],
      [0, 5.2],
    ],
    12,
    concrete,
  );
  const n = 12;
  const ball: P2[] = Array.from({ length: n + 1 }, (_, i) => {
    const a = -1 + (i / n) * (1 + Math.PI / 2);
    return [Math.cos(a) * 3.7, 8.3 + Math.sin(a) * 3.7];
  });
  b.lathe([0, z], ball, 18, paint(Surface.Plaster, '#e8e8e2'));
}

/** A site office: somebody brought it along. */
function cabin(b: Builder): void {
  const blue = paint(Surface.Seam, '#3c6a94');
  const f = frame(-2.95, 0, -0.05);
  b.box([-2.95, 2.95], [0, 2.7], [-2.55, -0.06], blue, P.zinc);
  for (const u of [0.5, 3.9]) {
    b.block(f, [u, u + 1.4], [1, 2.1], [0, 0.04], paint(Surface.Pane, '#454e57'));
  }
  b.block(f, [2.3, 3.2], [0.1, 2.2], [0, 0.04], white);
}

export interface LandmarkBuild {
  readonly build: (b: Builder, r: Random) => void;
  readonly isGlass?: boolean;
}

export const LANDMARKS: Readonly<Record<LandmarkModel, LandmarkBuild>> = {
  site: { build: site },
  parliament: { build: parliament },
  dome: { build: dome },
  cone: { build: cone },
  pane: { build: pane(white), isGlass: true },
  darkPane: { build: pane(paint(Surface.Pane, '#4a1f16')) },
  flag: { build: flagpole(12.7, '#2f8f5b') },
  halfFlag: { build: flagpole(6.6, '#e2703a') },
  pole: { build: flagpole(null, '') },
  check: { build: check },
  door: { build: door },
  office1: { build: office(1) },
  office3: { build: office(3) },
  office6: { build: office(6) },
  radome: { build: radome },
  barrier: { build: barrier(false) },
  openBarrier: { build: barrier(true) },
  scaffold: { build: scaffold },
  cabin: { build: cabin },
};
