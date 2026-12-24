import {
  frame,
  outline,
  paint,
  Surface,
  turned,
  type Builder,
  type Opening,
  type P2,
} from './builder';
import { ledge, P, row, stack, storeys, wallsOf, type Block, type Grid, type Model } from './parts';

// Brick: programs are a red Gewerbehof, where work is done behind large arched windows. Libraries are
// a warehouse of yellow brick, where things are stored that others come to fetch: few windows, many doors.

const red = paint(Surface.Brick, '#96543f');
const yellow = paint(Surface.Brick, '#c2a271');
/** The yellow clinkers of the warehouses. Lighter than any program, or the two would look alike from far away. */
const clinker = paint(Surface.Brick, '#cfae70');
const paleClinker = paint(Surface.Brick, '#dcc592');
const darkBrick = paint(Surface.Brick, '#6f4a3c');
const wood = paint(Surface.Wood, '#5b4a36');

const WORKSHOP: Grid = {
  bay: 4.4,
  share: 0.72,
  sill: 0.85,
  head: 0.5,
  arch: 'segment',
  fill: 'grid',
  frame: P.steel,
  depth: 0.42,
  columns: 5,
  rows: 5,
};

/** Yellow arches over the windows of one side, and ledges between its floors. */
function yellowArches(b: Builder, block: Block, grid: Grid): void {
  if (!b.detailed) {
    return;
  }
  for (const [f, width] of wallsOf(block, block.y)) {
    for (let k = 0; k < block.floors; k++) {
      for (const o of row(width, k * block.floor, block.floor, grid)) {
        b.trim(f, outline(o).slice(1, -1), 0.3, [0, 0.09], yellow);
        b.block(f, [o.u0 - 0.12, o.u1 + 0.12], [o.v0 - 0.18, o.v0], [0, 0.14], P.socle);
      }
      b.block(
        f,
        [0, width],
        [(k + 1) * block.floor - 0.12, (k + 1) * block.floor + 0.06],
        [0, 0.1],
        yellow,
      );
    }
  }
}

/** The edge of a flat brick roof: a parapet with small teeth. */
function parapet(b: Builder, block: Block, y: number): void {
  for (const [f, width] of wallsOf(block, y)) {
    b.block(f, [0, width], [0, 0.9], [-0.4, 0.12], red);
    for (let u = 0.3; b.detailed && u < width; u += 0.6) {
      b.block(f, [u - 0.14, u + 0.14], [0.35, 0.85], [0.12, 0.28], yellow);
    }
    b.block(f, [0, width], [0.9, 1.1], [-0.5, 0.36], P.zinc);
  }
  b.box(
    [block.x[0] + 0.3, block.x[1] - 0.3],
    [y, y + 0.25],
    [block.z[0] + 0.3, block.z[1] - 0.3],
    P.roofing,
  );
}

function gate(b: Builder, x: number, z: number): void {
  const f = frame(x - 1.7, 0, z + 0.04);
  b.wall(
    f,
    [0, 3.4],
    [0, 4.1],
    [
      {
        u0: 0.2,
        u1: 3.2,
        v0: 0,
        v1: 3.7,
        arch: 'segment',
        fill: 'door',
        frame: P.green,
        depth: 0.6,
      },
    ],
    yellow,
  );
}

/** A workshop in a yard: one floor, roof windows to the north, a small chimney. */
function shed(b: Builder): void {
  b.box([-7, 7], [0, 0.06], [-14, 0], P.path);
  const block: Block = { x: [-6.4, 6.4], z: [-12.6, -2.4], y: 0, floors: 1, floor: 3 };
  const grid = { ...WORKSHOP, sill: 0.9, head: 0.35, columns: 4, rows: 3 };
  storeys(b, block, grid, red);
  yellowArches(b, block, grid);
  gate(b, 0, -2.4);
  // Saw-tooth roof: glass on the steep side.
  for (let i = 0; i < 3; i++) {
    const z = -2.4 - i * 3.4;
    b.sweep(
      [-6.5, 6.5],
      [
        [z + 0.1, 3],
        [z - 0.1, 4.6],
        [z - 3.4, 3],
      ],
      [P.zinc, P.roofing],
      red,
    );
    const f = frame(-6.4, 0, z + 0.06);
    b.wall(
      f,
      [0.4, 12.4],
      [3.15, 4.4],
      [
        {
          u0: 0.6,
          u1: 12.2,
          v0: 3.25,
          v1: 4.35,
          fill: 'grid',
          frame: P.steel,
          depth: 0.05,
          columns: 10,
          rows: 2,
        },
      ],
      P.zinc,
    );
  }
  stack(b, 5.6, -13.2, 6.4, 0.42, red, yellow);
}

/** Two floors with a gable to the street. */
function workshop(b: Builder): void {
  b.box([-8, 8], [0, 0.06], [-15, 0], P.path);
  const block: Block = { x: [-7, 7], z: [-13.4, -1], y: 0, floors: 2, floor: 3.9 };
  const grid = { ...WORKSHOP, columns: 4, rows: 4 };
  storeys(b, block, grid, red);
  yellowArches(b, block, grid);
  gate(b, 0, -1);
  b.sweep(
    [-7.3, 7.3],
    [
      [-0.6, 7.7],
      [-7.2, 11.2],
      [-13.8, 7.7],
    ],
    [P.tileDark],
    red,
  );
  const f = frame(-3, 7.8, -1);
  b.block(f, [0, 6], [0, 2], [-2.4, 0.1], red);
  b.block(f, [1.2, 4.8], [2, 3.2], [-2.4, 0.1], red, P.zinc);
  b.wall(
    frame(-3, 7.8, -0.88),
    [1.9, 4.1],
    [0.4, 2.7],
    [
      {
        u0: 2.1,
        u1: 3.9,
        v0: 0.6,
        v1: 2.5,
        arch: 'round',
        fill: 'grid',
        frame: P.steel,
        depth: 0.05,
      },
    ],
    yellow,
  );
  stack(b, 6.4, -13.6, 13.4, 0.75, red, yellow);
}

/** The commercial yard (Gewerbehof): floors of workshops with big arched steel windows. */
function gewerbehof(
  b: Builder,
  floors: number,
  width: number,
  depth: number,
  chimney: number,
): void {
  const half = width / 2 - 0.6;
  const block: Block = { x: [-half, half], z: [-depth + 3.6, -0.6], y: 0, floors, floor: 4.2 };
  storeys(b, block, WORKSHOP, red);
  yellowArches(b, block, WORKSHOP);
  gate(b, 0, -0.6);
  const top = floors * 4.2;
  for (const [f, w] of wallsOf(block, 0)) {
    const n = Math.round(w / WORKSHOP.bay);
    for (let i = 0; i <= n; i++) {
      const u = Math.min(w - 0.45, Math.max(0.45, (i * w) / n));
      b.block(f, [u - 0.45, u + 0.45], [0, top + 0.8], [0, 0.3], red);
      b.block(f, [u - 0.55, u + 0.55], [top - 0.6, top - 0.3], [0, 0.42], yellow);
    }
  }
  parapet(b, block, top);
  // The stepped gable in the middle.
  for (const [a, h] of [
    [4.6, 1.3],
    [3.3, 2.4],
    [2, 3.4],
  ] as const) {
    b.box([-a, a], [top + 1.1, top + 1.1 + h], [-1.2, -0.55], red, P.zinc);
  }
  // On the roof a water tank; behind the house the chimney.
  const z = -depth / 2;
  for (const [x, dz] of [
    [-1.1, 1.1],
    [1.1, 1.1],
    [-1.1, -1.1],
    [1.1, -1.1],
  ] as const) {
    b.box(
      [-half + 4 + x - 0.1, -half + 4 + x + 0.1],
      [top, top + 3],
      [z + dz - 0.1, z + dz + 0.1],
      P.steel,
    );
  }
  b.lathe(
    [-half + 4, z],
    [
      [1.75, top + 3],
      [1.75, top + 5.6],
    ],
    14,
    wood,
  );
  b.lathe(
    [-half + 4, z],
    [
      [1.95, top + 5.6],
      [0.05, top + 6.6],
    ],
    14,
    P.zinc,
  );
  stack(b, half - 3, -depth + 1.8, chimney, 1.7, red, yellow);
}

/** The brick skyscraper of the 1920s, after the tower of the Borsig works in Tegel. */
function borsigTower(b: Builder): void {
  const foot: Block = { x: [-12, 12], z: [-24.6, -0.6], y: 0, floors: 4, floor: 4.6 };
  const grid: Grid = {
    bay: 3,
    share: 0.56,
    sill: 0.8,
    head: 0.5,
    fill: 'grid',
    frame: P.steel,
    depth: 0.4,
    columns: 3,
    rows: 4,
    pier: { width: 0.8, out: 0.45, paint: red },
  };
  storeys(b, foot, grid, darkBrick);
  gate(b, 0, -0.2);
  parapet(b, foot, 18.4);
  let y = 19;
  for (const [half, floors] of [
    [9, 12],
    [7.4, 3],
    [5.6, 2],
  ] as const) {
    const block: Block = {
      x: [-half, half],
      z: [-12.6 - half, -12.6 + half],
      y,
      floors,
      floor: 4.2,
    };
    storeys(b, block, grid, darkBrick);
    y += floors * 4.2;
    // Bands of yellow, and a zigzag crown.
    ledge(b, block, y, 0.8, 0.5, yellow, P.roofing);
    for (const [f, w] of wallsOf(block, y + 0.8)) {
      const n = Math.round(w / 1.6);
      for (let i = 0; i < n; i++) {
        const u = (i * w) / n;
        b.quad(
          [
            [...at(f, u)],
            [...at(f, u + w / n)],
            [...at(f, u + w / n / 2, 1.5)],
            [...at(f, u + w / n / 2, 1.5)],
          ],
          red,
        );
      }
    }
    y += 0.8;
  }
  b.lathe(
    [0, -12.6],
    [
      [6.2, y],
      [4.4, y + 4],
      [0.3, y + 7],
    ],
    4,
    P.copper,
    Math.PI / 4,
  );
}
const at = (f: ReturnType<typeof frame>, u: number, v = 0) =>
  [f.x + f.nz * u + f.nx * 0.2, f.y + v, f.z - f.nx * u + f.nz * 0.2] as const;

// ---------- the warehouse ----------

const STORE: Grid = {
  bay: 3.2,
  share: 0.3,
  sill: 1.5,
  head: 0.9,
  arch: 'segment',
  fill: 'grid',
  frame: P.steel,
  depth: 0.4,
  columns: 2,
  rows: 3,
};

/** One column of loading doors, one per floor, with a beam to hoist the goods. */
function hatches(
  b: Builder,
  f: ReturnType<typeof frame>,
  u: number,
  floors: number,
  floor: number,
  top: number,
): void {
  for (let k = 0; k < floors; k++) {
    const o: Opening = {
      u0: u - 0.95,
      u1: u + 0.95,
      v0: k * floor + 0.25,
      v1: k * floor + 2.9,
      arch: 'segment',
      fill: 'door',
      frame: P.green,
      depth: 0.3,
    };
    // On a pier of its own, so the windows behind don't matter.
    b.wall(
      { ...f, x: f.x + f.nx * 0.35, z: f.z + f.nz * 0.35 },
      [u - 1.35, u + 1.35],
      [k * floor, (k + 1) * floor],
      [o],
      darkBrick,
    );
    b.block(f, [u - 1.2, u + 1.2], [k * floor + 0.1, k * floor + 0.24], [0.3, 1.1], P.steel);
  }
  for (const [side, from] of [
    [1, 0.35],
    [-1, 0],
  ] as const) {
    b.face(turned(f, u + side * 1.35, from, side), 0, 0.35, 0, top, 0, darkBrick);
  }
  const gable: P2[] = [
    [u - 1.35, floors * floor],
    [u, floors * floor + 1.7],
    [u + 1.35, floors * floor],
  ];
  const [a, c, e] = gable as [P2, P2, P2];
  const p = ([q, v]: P2, d: number) =>
    [f.x + f.nz * q + f.nx * d, f.y + v, f.z - f.nx * q + f.nz * d] as const;
  b.quad([p(a, 0.35), p(e, 0.35), p(c, 0.35), p(c, 0.35)], darkBrick);
  b.quad([p(a, 0.45), p(c, 0.45), p(c, -3), p(a, -3)], P.tileDark);
  b.quad([p(c, 0.45), p(e, 0.45), p(e, -3), p(c, -3)], P.tileDark);
  b.block(
    f,
    [u - 0.12, u + 0.12],
    [floors * floor + 0.5, floors * floor + 0.75],
    [0, 1.9],
    P.steel,
  );
}

/** A long house of `floors`, with a steep roof and loading doors to the street. */
function warehouse(
  b: Builder,
  width: number,
  depth: number,
  floors: number,
  doors: readonly number[],
  rise: number,
): void {
  b.box([-width / 2, width / 2], [0, 0.06], [-depth, 0], P.path);
  const half = width / 2 - 0.5;
  const block: Block = { x: [-half, half], z: [-depth + 0.8, -2], y: 0, floors, floor: 3.4 };
  storeys(b, block, STORE, clinker);
  const top = floors * 3.4;
  for (const [f, w] of wallsOf(block, 0)) {
    b.block(f, [0, w], [0, 0.7], [0, 0.12], P.socle);
    for (let k = 1; k <= floors; k++) {
      b.block(f, [0, w], [k * 3.4 - 0.15, k * 3.4 + 0.08], [0, 0.12], darkBrick);
    }
  }
  const middle = (block.z[0] + block.z[1]) / 2;
  b.sweep(
    [-half - 0.3, half + 0.3],
    [
      [block.z[1] + 0.5, top],
      [middle, top + rise],
      [block.z[0] - 0.5, top],
    ],
    [P.tileDark],
    clinker,
  );
  for (const x of doors) {
    hatches(b, frame(0, 0, block.z[1]), x, floors, 3.4, top);
  }
  // The ramp where the wagons stop.
  b.box([-half, half], [0, 0.25], [-2, -0.7], P.socle);
}

/** The tall granary: closed brick between piers, light only in narrow slits, an elevator house on top. */
function granary(b: Builder): void {
  const foot: Block = { x: [-11.5, 11.5], z: [-23.5, -1.5], y: 0, floors: 1, floor: 6 };
  storeys(
    b,
    foot,
    {
      bay: 3.8,
      share: 0.66,
      sill: 0,
      head: 1.2,
      arch: 'round',
      fill: 'door',
      frame: P.green,
      depth: 0.6,
    },
    darkBrick,
  );
  ledge(b, foot, 6, 0.5, 0.35, P.socle);
  const slits: Grid = {
    bay: 2.85,
    share: 0.2,
    sill: 1.2,
    head: 1.4,
    fill: 'plain',
    frame: P.steel,
    depth: 0.35,
    pier: { width: 1, out: 0.6, paint: paleClinker },
  };
  let y = 6.5;
  for (const [block, floors] of [
    [{ x: [-11.3, 11.3], z: [-23.3, -1.7] }, 14],
    [{ x: [-7.5, 7.5], z: [-19.5, -5.5] }, 4],
  ] as const) {
    storeys(b, { ...block, y, floors, floor: 4.6 }, slits, clinker);
    y += floors * 4.6;
    ledge(b, block, y, 1.2, 0.8, paleClinker, P.roofing);
    y += 1.2;
  }
  b.sweep(
    [-8.1, 8.1],
    [
      [-4.9, y],
      [-12.5, y + 7],
      [-20.1, y],
    ],
    [P.copper],
    paleClinker,
  );
}

export const WORKS: readonly Model[] = [
  { width: 14, depth: 14, height: 6.4, build: shed },
  { width: 16, depth: 15, height: 13.4, build: workshop },
  {
    width: 24,
    depth: 22,
    height: 26,
    build: (b) => {
      gewerbehof(b, 4, 24, 22, 26);
    },
  },
  {
    width: 26,
    depth: 25,
    height: 50,
    build: (b) => {
      gewerbehof(b, 9, 26, 25, 50);
    },
  },
  { width: 25.5, depth: 25.5, height: 105, build: borsigTower },
];

export const WAREHOUSES: readonly Model[] = [
  {
    width: 14,
    depth: 11,
    height: 5.6,
    build: (b) => {
      warehouse(b, 14, 11, 1, [-3.2, 3.2], 2.2);
    },
  },
  {
    width: 18,
    depth: 14,
    height: 11.4,
    build: (b) => {
      warehouse(b, 18, 14, 2, [-4.8, 4.8], 4.6);
    },
  },
  {
    width: 22,
    depth: 18,
    height: 25,
    build: (b) => {
      warehouse(b, 22, 18, 5, [-6.4, 0, 6.4], 8);
    },
  },
  {
    width: 24,
    depth: 22,
    height: 47,
    build: (b) => {
      warehouse(b, 24, 22, 11, [-7, 0, 7], 9.6);
    },
  },
  { width: 24.6, depth: 24.6, height: 99, build: granary },
];
