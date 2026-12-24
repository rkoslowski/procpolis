import type { Piece } from './civic-layout';
import { METER, PLINTH, type Size, type Span } from './landmark';
import type { Rect } from './treemap';

// The center on the Spree (ADR 0035): a strip between the two halves of the files, with the river along its middle and the
// landmarks on its banks. It lies at the origin and never moves, however the files grow. Lengths here are in meters: x to
// the east, z to the south, from the middle of the bridge between the TV Tower and the City gates. Pure TypeScript, no DOM
// and no Three.js.

/** Half of the width of the river. */
export const SHORE = 28;
/** How far the water lies below its banks. */
export const WATER = 1.5;
/** Between the river and the plots: a street and a promenade. */
const QUAY = 22;
/** Between the plots and the files, as wide as a street with trees. */
const EDGE = 26;
/** Between plots of one group, and between groups. */
const LANE = 14;
const AVENUE = 34;

type Plot = readonly [name: string, width: number, depth: number];

/** Groups of plots from west to east. The TV Tower and the City gates stand at x = 0, on both ends of the bridge. */
const NORTH: readonly (readonly Plot[])[] = [
  [
    ['Power station', 122, 156],
    ['Fire station', 72, 62],
  ],
  [
    ['Reichstag', 176, 192],
    ['TV Tower', 92, 136],
    ['Town hall', 176, 164],
  ],
  [
    ['Shipyard', 96, 112],
    ['Container terminal', 130, 136],
  ],
];
const SOUTH: readonly (readonly Plot[])[] = [
  [
    ['Gasometer', 122, 148],
    ['Storage', 112, 112],
  ],
  [['City gates', 134, 112]],
  [
    ['Apps', 140, 132],
    ['Workshop', 112, 80],
    ['Tacheles', 104, 60],
  ],
  // At the end, because it is empty most of the time.
  [['Unsorted', 60, 60]],
];
/** Those whose front is the water itself. */
const ON_THE_WATER = new Set(['Shipyard']);

const deepest = (groups: readonly (readonly Plot[])[]): number =>
  Math.max(...groups.flat().map(([, , depth]) => depth));

/** Where the files behind and in front of the center begin. */
export const NORTH_EDGE = -(SHORE + QUAY + deepest(NORTH) + EDGE);
export const SOUTH_EDGE = SHORE + QUAY + deepest(SOUTH) + EDGE;

interface Row {
  readonly plots: readonly (readonly [name: string, plot: Rect])[];
  /** The middle of each avenue between two groups. */
  readonly avenues: readonly number[];
}

function inARow(
  groups: readonly (readonly Plot[])[],
  middle: string,
  zOf: (name: string, depth: number) => number,
): Row {
  const plots: [string, Rect][] = [];
  const avenues: number[] = [];
  let x = 0;
  for (const group of groups) {
    if (plots.length > 0) {
      x += AVENUE - LANE;
      avenues.push(x - AVENUE / 2);
    }
    for (const [name, width, depth] of group) {
      plots.push([name, { x, z: zOf(name, depth), width, depth }]);
      x += width + LANE;
    }
  }
  const center = plots.find(([name]) => name === middle)?.[1];
  const shift = center === undefined ? 0 : center.x + center.width / 2;
  return {
    plots: plots.map(([name, plot]) => [name, { ...plot, x: plot.x - shift }]),
    avenues: avenues.map((avenue) => avenue - shift),
  };
}

const north = inARow(NORTH, 'TV Tower', (name, depth) =>
  ON_THE_WATER.has(name) ? -SHORE - depth : -SHORE - QUAY - depth,
);
const south = inARow(SOUTH, 'City gates', () => SHORE + QUAY);
const inMeters = [...north.plots, ...south.plots];

/** The ground of each landmark, in units of the city. Every landmark keeps it, whether or not the others are there. */
export const PLOTS: Readonly<Record<string, Rect>> = Object.fromEntries(
  inMeters.map(([name, { x, z, width, depth }]) => [
    name,
    { x: x * METER, z: z * METER, width: width * METER, depth: depth * METER },
  ]),
);

const WEST = Math.min(...inMeters.map(([, { x }]) => x)) - EDGE;
const EAST = Math.max(...inMeters.map(([, { x, width }]) => x + width)) + EDGE;
/** The whole center, in units of the city. */
export const CENTER: Rect = {
  x: WEST * METER,
  z: NORTH_EDGE * METER,
  width: (EAST - WEST) * METER,
  depth: (SOUTH_EDGE - NORTH_EDGE) * METER,
};

/** The streets of the center, for its model: along the river, along the files, and between the groups. */
export const STREETS = {
  x: [WEST, EAST],
  /** The quay in the north ends before the first plot that touches the water. */
  northQuay: [
    WEST,
    Math.min(...north.plots.filter(([name]) => ON_THE_WATER.has(name)).map(([, { x }]) => x)) -
      AVENUE / 2,
  ],
  north: north.avenues,
  south: south.avenues,
  /** The middle of a street, from the shore and from the edge of the files. */
  fromShore: 14,
  fromEdge: EDGE / 2,
} as const satisfies Record<string, Span | readonly number[] | number>;
/** Where the lawn has a hole: harbors have water of their own. `back` is where it goes on behind them. */
export const HARBORS: readonly { readonly x: Span; readonly back: number }[] = north.plots
  .filter(([name]) => ON_THE_WATER.has(name))
  .map(([, { x, width, z }]) => ({ x: [x, x + width], back: z }));

/** The models of the ground, with their width, height and depth in meters. */
export const MODELS = {
  centerSite: [EAST - WEST, 4, SOUTH_EDGE - NORTH_EDGE],
  reach: [400, 4, SOUTH_EDGE - NORTH_EDGE],
  spreeBridge: [20, 9, 2 * SHORE + 16],
  linden: [10, 13, 10],
  pocketPark: [42, 13, 42],
  copse: [36, 13, 36],
} as const satisfies Record<string, Size>;

const NAME = 'Center';

/** What lies between the plots: the river with its banks, streets and trees. `width` is that of all the ground. */
export function groundOf(width: number): Piece[] {
  const pieces: Piece[] = [];
  const put = (model: keyof typeof MODELS, x: number, z: number, more: Partial<Piece> = {}) => {
    const [wide, height, depth] = MODELS[model];
    const y = model === 'linden' ? PLINTH : model === 'copse' ? PLINTH - 0.5 : 0;
    pieces.push({
      quarter: NAME,
      model,
      box: {
        x: (x - wide / 2) * METER,
        z: (z - depth / 2) * METER,
        width: wide * METER,
        depth: depth * METER,
        base: y * METER,
        height: height * METER,
      },
      place: null,
      ...more,
    });
  };
  const middle = (NORTH_EDGE + SOUTH_EDGE) / 2;
  put('centerSite', (WEST + EAST) / 2, middle);
  const [wide] = MODELS.reach;
  for (const [from, side] of [
    [WEST, -1],
    [EAST, 1],
  ] as const) {
    const count = Math.ceil((width / 2 / METER - side * from) / wide);
    for (let i = 0; i < count; i++) {
      put('reach', from + side * (i + 0.5) * wide, middle);
    }
  }
  for (const x of [0, north.avenues[0] ?? 0, STREETS.northQuay[1]]) {
    put('spreeBridge', x, 0);
  }
  // Lindens along both banks, but not where a bridge is.
  for (let x = WEST + 10; x < EAST; x += 21) {
    for (const side of [-1, 1]) {
      const isFree = [0, north.avenues[0] ?? 0, STREETS.northQuay[1]].every(
        (bridge) => Math.abs(bridge - x) > 18,
      );
      if (isFree && (side > 0 || x < STREETS.northQuay[1])) {
        put('linden', x, side * (SHORE + 5), { turn: x });
      }
    }
  }
  for (const { x, z, chance } of copses()) {
    put('copse', x, z, { turn: chance * 6.28 });
  }
  return pieces;
}

/** How far apart groups of trees stand at least, and how far they reach beyond the landmarks. */
const COPSE_STEP = 44;
const COPSE_REACH = 700;

/** Groups of trees on the meadows along the river, in meters: not on plots and streets, nor right in front of a landmark. */
function copses(): { readonly x: number; readonly z: number; readonly chance: number }[] {
  const half = MODELS.copse[0] / 2;
  const found: { x: number; z: number; chance: number }[] = [];
  const add = (row: Row, back: number, front: number, clear: number): void => {
    for (let z = back + half; z <= front - half; z += COPSE_STEP) {
      for (let x = WEST - COPSE_REACH; x <= EAST + COPSE_REACH; x += COPSE_STEP) {
        const chance = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
        const isFree =
          row.avenues.every((avenue) => Math.abs(avenue - x) > half + 9) &&
          row.plots.every(
            ([, plot]) =>
              x + half < plot.x ||
              x - half > plot.x + plot.width ||
              z + half < plot.z ||
              z - half > plot.z + plot.depth + clear,
          );
        if (isFree && chance < 0.45) {
          found.push({ x, z, chance: chance / 0.45 });
        }
      }
    }
  };
  // Between the street along the files and the one along the river, each with its sidewalks.
  add(north, NORTH_EDGE + STREETS.fromEdge + 9, -SHORE - QUAY, 0);
  add(south, SHORE + QUAY, SOUTH_EDGE - STREETS.fromEdge - 9, 12);
  return found;
}

/** What stands on the plot of a landmark that has nothing to show on this machine. */
export function parkOn(name: string, plot: Rect): Piece[] {
  const [wide, high] = MODELS.pocketPark;
  const columns = Math.max(1, Math.round(plot.width / METER / wide));
  const rows = Math.max(1, Math.round(plot.depth / METER / wide));
  const [width, depth] = [plot.width / columns, plot.depth / rows];
  return Array.from({ length: columns * rows }, (_, i) => ({
    quarter: name,
    model: 'pocketPark',
    box: {
      x: plot.x + (i % columns) * width,
      z: plot.z + Math.floor(i / columns) * depth,
      width,
      depth,
      base: BANK - 0.5 * METER,
      height: high * METER,
    },
    turn: i % 2 === 0 ? 0 : Math.PI, // or it would look like wallpaper
    place: null,
  }));
}

/** How high the ground of the center lies, in units of the city. */
export const BANK = PLINTH * METER;

const SYSTEM = new Set(
  ['', 'bin', 'boot', 'dev', 'etc', 'lib', 'lib64', 'nix', 'opt', 'ostree', 'proc', 'run'].concat([
    'sbin',
    'snap',
    'sys',
    'sysroot',
    'tmp',
    'usr',
    'var',
  ]),
);
const OWN = ['/var/home', '/run/media', '/var/mnt'];

/** Whether a root belongs to the system. Everything else is the user's own: homes, disks, and what we don't know. */
export const isOfSystem = (path: string): boolean =>
  SYSTEM.has(path.split('/')[1] ?? '') &&
  !OWN.some((own) => path === own || path.startsWith(`${own}/`));
