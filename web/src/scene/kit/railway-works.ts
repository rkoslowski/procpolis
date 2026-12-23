import { PLINTH, type Size } from '../../layout/landmark';
import { MODELS } from '../../layout/railway-works';
import { frame, paint, Surface, type Builder, type P2, type P3, type Paint } from './builder';
import { LAMP, P, ring, row, type Grid, type LandmarkBuild } from './parts';

// The railway works: two brick halls without their roofs, so that the machines in them can be seen. Which model means
// what is decided in layout/railway-works.ts, which also has their sizes. In meters: x from the middle, the front at
// z = 0.

const brick = paint(Surface.Brick, '#96543a');
const pale = paint(Surface.Brick, '#b98a5e');
const floor = paint(Surface.Slabs, '#8f8a80');
const cobble = paint(Surface.Slabs, '#7d776c');
const steel = paint(Surface.Metal, '#99a2a6');
const green = paint(Surface.Metal, '#4c6f5c');
const cast = paint(Surface.Metal, '#3b4548');
const wood = paint(Surface.Wood, '#9a7450');
const red = paint(Surface.Paint, '#a8382a');
const dark = paint(Surface.Paint, '#1c1e20');
const white = paint(Surface.Paint, '#e4e2da');
const orange = paint(Surface.Paint, '#d9772b');
const card = paint(Surface.Wood, '#b58a56');
const GRAFFITI = ['#e3472f', '#2f8fc4', '#efc23a', '#4fae5b', '#c44f9d'].map((color) =>
  paint(Surface.Paint, color),
);

const WINDOWS: Grid = {
  bay: 6.4,
  share: 0.62,
  sill: 2.4,
  head: 2.4,
  arch: 'segment',
  fill: 'grid',
  columns: 5,
  rows: 7,
};

/** A hall with a back wall and half of its sides, and the steel that carried its roof. */
const hall =
  ([width, height, depth]: Size): LandmarkBuild['build'] =>
  (b, r) => {
    const half = width / 2 - 0.6;
    const back = -depth + 0.8;
    const eaves = height - 9;
    b.box([-half, half], [0, 0.25], [back, -0.6], floor);
    b.wall(
      frame(-half, 0, back),
      [0, 2 * half],
      [0, eaves],
      row(2 * half, 0, eaves, WINDOWS),
      brick,
    );
    b.face(frame(half, 0, back - 0.4, Math.PI), 0, 2 * half, 0, eaves, 0, brick);
    b.box([-half, half], [eaves, eaves + 0.5], [back - 0.6, back + 0.2], P.trim);
    // Gables like the teeth of a saw, one for each row of skylights.
    const teeth = Math.round((2 * half) / 12);
    const wide = (2 * half) / teeth;
    for (let i = 0; i < teeth; i++) {
      const x = -half + i * wide;
      const f = frame(x, eaves + 0.5, back);
      const top: P3 = [x + wide * 0.3, height - 2.4, back];
      const [a, c]: [P3, P3] = [
        [x, eaves + 0.5, back],
        [x + wide, eaves + 0.5, back],
      ];
      b.quad([a, c, top, top], brick);
      b.quad([c, a, top, top], brick);
      ring(b, [x + wide * 0.36, eaves + 3], [0, 1.1], back + 0.06, dark);
      b.block(f, [wide - 0.5, wide], [0, 1.4], [-0.3, 0.3], P.trim);
    }
    // The sides end half way, so that they hide nothing.
    for (const s of [-1, 1]) {
      const long = depth * 0.4;
      const x: P2 = s < 0 ? [-half - 0.5, -half] : [half, half + 0.5];
      b.box(x, [0, eaves], [back, back + long], brick);
      for (let i = 0; i < 5; i++) {
        b.box(
          x,
          [0, eaves - (i + 1) * (eaves / 6)],
          [back + long + i * 2, back + long + (i + 1) * 2],
          brick,
        );
      }
    }
    // Columns of cast iron, and thin trusses from side to side.
    const frames = Math.round(depth / 26);
    for (let i = 1; i <= frames; i++) {
      const z = back + (i * (depth - 3)) / frames;
      for (const x of [-half + 0.4, 0, half - 0.4]) {
        b.lathe(
          [x, z],
          [
            [0.55, 0.2],
            [0.32, 1.2],
            [0.3, eaves - 1],
            [0.7, eaves],
          ],
          10,
          green,
        );
      }
      b.box([-half, half], [eaves, eaves + 0.5], [z - 0.25, z + 0.25], green);
    }
    b.box([-0.25, 0.25], [eaves + 0.5, eaves + 0.9], [back, -1.4], green);
    // Somebody has been here with paint.
    for (let i = 0; i < 9; i++) {
      const u = r() * (2 * half - 8);
      const m = GRAFFITI[i % GRAFFITI.length] ?? red;
      b.face(frame(-half, 0, back), u, u + 2 + r() * 4, 0.4, 1.2 + r() * 1.1, 0.03, m);
    }
  };

function waterTower(b: Builder): void {
  const at: P2 = [0, -7.5];
  const turn = (profile: readonly P2[], m: Paint, segments = 24): void => {
    b.lathe(at, profile, segments, m, 0, 10);
  };
  turn(
    [
      [5.2, 0],
      [4.7, 2],
      [4.3, 22],
    ],
    brick,
  );
  turn(
    [
      [4.4, 7],
      [4.8, 7.3],
      [4.8, 8],
      [4.4, 8.3],
    ],
    P.trim,
  );
  turn(
    [
      [4.3, 21],
      [6.6, 24],
      [6.6, 32],
      [7, 32.4],
    ],
    pale,
  );
  turn(
    [
      [7.1, 32.4],
      [4, 35.6],
      [0.4, 37.2],
      [0, 38],
    ],
    P.tileDark,
  );
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const f = frame(at[0] + Math.sin(a) * 6.62, 25.4, at[1] + Math.cos(a) * 6.62, a);
    b.face(f, -0.9, 0.9, 0, 4, 0.03, dark);
    const low = frame(at[0] + Math.sin(a) * 4.45, 12, at[1] + Math.cos(a) * 4.45, a);
    b.face(low, -0.5, 0.5, 0, 3, 0.05, dark);
  }
}

// ---------- machines ----------

/** A lathe with its flywheel, on a bed of cast iron. */
function machine(b: Builder): void {
  b.box([-4.2, 4.2], [0, 0.6], [-6.8, -0.8], cast);
  b.box([-3.8, 3.8], [0.6, 3], [-5.4, -2], green);
  b.box([-3.8, -1.4], [3, 6.4], [-5.6, -1.8], green);
  b.box([-4, -1.2], [6.4, 7.2], [-5.8, -1.6], cast);
  b.box([1.8, 3.6], [3, 5], [-5, -2.4], cast);
  b.box([-1.4, 1.8], [3.7, 4.3], [-4, -3.4], steel);
  b.box([-0.2, 0.8], [3, 4.8], [-3.2, -1.6], red);
  const f = frame(0, 0, -1.76);
  ring(b, [-2.6, 4.7], [0.9, 1.4], -1.6, steel);
  b.face(f, -3.2, -2, 3.3, 3.7, 0.02, dark);
  b.box([-3.8, 3.8], [2.6, 3], [-5.4, -1.8], steel);
}

/** Where cables come together: a gray box with levers, as at a railway. */
function signalBox(b: Builder): void {
  b.box([-2.8, 2.8], [0, 0.4], [-4.1, -0.3], cast);
  b.box([-2.5, 2.5], [0.4, 3], [-3.8, -0.6], steel, cast);
  for (let i = 0; i < 4; i++) {
    const x = -1.8 + i * 1.2;
    b.strut([x, 1, -0.6], [x, 2.4, -0.2], 0.3, i % 2 === 0 ? red : white);
  }
}

/** A reel of cable on a post: the root of a USB bus. */
function usbHub(b: Builder): void {
  b.box([-2.3, 2.3], [0, 0.6], [-4.8, -0.2], cast);
  b.box([-0.5, 0.5], [0.6, 7], [-3, -2], cast);
  for (const z of [-3.9, -1.5]) {
    ring(b, [0, 5.2], [0, 2.4], z + 0.4, wood);
    ring(b, [0, 5.2], [0, 0.5], z + 0.45, steel);
  }
  const n = b.detailed ? 20 : 8;
  const at = (k: number, z: number): P3 => {
    const a = (2 * Math.PI * k) / n;
    return [Math.cos(a) * 1.8, 5.2 + Math.sin(a) * 1.8, z];
  };
  for (let k = 0; k < n; k++) {
    b.quad([at(k, -1.2), at(k, -3.6), at(k + 1, -3.6), at(k + 1, -1.2)], dark);
  }
}

/** A workbench with a vise, and tools on the board behind it. */
function bench(b: Builder): void {
  b.box([-3.3, 3.3], [2.2, 2.6], [-3.8, -0.4], wood);
  for (const x of [-3, 2.6]) {
    for (const z of [-3.6, -0.9]) {
      b.box([x, x + 0.45], [0, 2.2], [z, z + 0.45], wood);
    }
  }
  b.box([-3.3, 3.3], [2.6, 5], [-4.2, -3.9], P.shutter);
  const f = frame(0, 0, -3.88);
  for (let i = 0; i < 6; i++) {
    const u = -2.7 + i;
    b.block(f, [u, u + 0.42], [3.2, 4 + (i % 3) * 0.3], [0, 0.12], i % 2 === 0 ? steel : red);
  }
  b.box([-2.6, -1.3], [2.6, 3.5], [-2, -0.7], cast);
  b.box([0.6, 2.4], [2.6, 3.1], [-2.8, -1.4], orange);
}

/** A desk to steer something with: levers and buttons. */
function consoleDesk(b: Builder): void {
  b.box([-2.4, 2.4], [0, 2.4], [-3.4, -1], P.steel);
  b.sweep(
    [-2.6, 2.6],
    [
      [-0.5, 2.2],
      [-0.5, 2.5],
      [-3.5, 3.6],
      [-3.7, 2.2],
    ],
    [cast, steel, cast],
    cast,
  );
  for (let i = 0; i < 6; i++) {
    for (let k = 0; k < 2; k++) {
      const x = -2 + i * 0.7;
      const z = -1.4 - k * 0.8;
      const y = 2.5 + ((-0.5 - z) / 3) * 1.1;
      b.box([x - 0.22, x + 0.22], [y, y + 0.22], [z - 0.22, z + 0.22], i === k * 3 ? red : white);
    }
  }
  b.strut([1.9, 2.9, -2.4], [2.2, 4.3, -2], 0.45, dark);
}

function studioCamera(b: Builder): void {
  for (const a of [0.3, 2.4, 4.5]) {
    b.strut([Math.sin(a) * 2.4, 0, -3.5 + Math.cos(a) * 2.4], [0, 4.4, -3.5], 0.45, cast);
  }
  b.box([-1.3, 1.3], [4.2, 6.4], [-5.8, -1.8], dark);
  b.box([-0.8, 0.8], [4.7, 6], [-1.8, -0.9], steel);
  ring(b, [0, 5.35], [0, 0.55], -0.86, paint(Surface.Glass, '#ffffff'));
  b.box([-0.4, 0.4], [6.4, 6.7], [-4.4, -2.6], steel);
}

function microphone(b: Builder): void {
  b.lathe(
    [0, -2],
    [
      [1.6, 0],
      [1.4, 0.35],
      [0.25, 0.5],
      [0.2, 4.4],
    ],
    14,
    cast,
  );
  b.lathe(
    [0, -2],
    [
      [0.4, 4.3],
      [0.85, 4.8],
      [0.95, 5.8],
      [0.7, 6.5],
      [0, 6.7],
    ],
    14,
    steel,
    0,
    10,
  );
  b.lathe(
    [0, -2],
    [
      [1, 5],
      [1, 5.25],
    ],
    14,
    dark,
    0,
    10,
  );
}

function parcel(b: Builder): void {
  b.box([-2.2, 2.2], [0, 3.8], [-4.6, -0.4], card);
  b.box([-0.35, 0.35], [0, 3.86], [-4.65, -0.34], orange);
  b.box([-2.25, 2.25], [1.7, 2.3], [-4.65, -0.34], orange);
  // An arrow that points up: something newer is in it.
  b.box([-0.35, 0.35], [3.86, 4.4], [-2.8, -2.2], orange);
  b.quad(
    [
      [-1, 4.3, -2.5],
      [1, 4.3, -2.5],
      [0, 5, -2.5],
      [0, 5, -2.5],
    ],
    orange,
  );
  b.quad(
    [
      [1, 4.3, -2.51],
      [-1, 4.3, -2.51],
      [0, 5, -2.51],
      [0, 5, -2.51],
    ],
    orange,
  );
}

function worksSite(b: Builder): void {
  const [width, , depth] = MODELS.worksSite;
  const half = width / 2;
  b.box([-half, half], [0, PLINTH], [-depth, 0], cobble);
  // The tracks that brought in the carriages end in the yard.
  for (const x of [-46, -30, 37]) {
    for (const rail of [-0.9, 0.9]) {
      b.box([x + rail - 0.13, x + rail + 0.13], [PLINTH, PLINTH + 0.15], [-46, -0.2], steel);
    }
  }
  b.box([13, 62], [PLINTH, PLINTH + 0.2], [-77, -43], floor);
}

export const LANDMARKS: Readonly<Record<keyof typeof MODELS, LandmarkBuild>> = {
  worksSite: { build: worksSite },
  mainHall: { build: hall(MODELS.mainHall) },
  sideHall: { build: hall(MODELS.sideHall) },
  waterTower: { build: waterTower },
  machine: { build: machine },
  signalBox: { build: signalBox },
  usbHub: { build: usbHub },
  bench: { build: bench },
  console: { build: consoleDesk },
  studioCamera: { build: studioCamera },
  microphone: { build: microphone },
  onAir: {
    build: (b) => {
      b.box([-2, 2], [0.2, 1.6], [-0.5, -0.1], LAMP);
    },
  },
  deviceLamp: {
    build: (b) => {
      b.box([-0.4, 0.4], [0, 0.8], [-0.85, -0.05], LAMP);
    },
  },
  parcel: { build: parcel },
  footprint: {
    build: (b) => {
      b.box([-4.3, 4.3], [0, 0.4], [-7.3, -0.2], cast);
    },
  },
  deviceCable: {
    build: (b) => {
      b.box([-0.5, 0.5], [0.02, 0.3], [-0.5, 0], dark);
    },
  },
  worksShed: {
    build: (b) => {
      b.box([-2.8, 2.8], [0, 3.8], [-5.8, -0.2], brick, P.roofing);
    },
  },
};
