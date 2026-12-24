import type { Piece } from './civic-layout';
import { METER, PLINTH, type Size } from './landmark';
import type { Rect } from './treemap';

// The landmarks (ADR 0035): how large the ground of each is, and where it lies on the banks of the Spree. In a small city they
// stand side by side. The larger it is, the further apart they are, with files between them (ADR 0037). Lengths are in units
// of the city: x to the east, z to the south, from the middle of the river. Pure TypeScript, no DOM and no Three.js.

/** In meters: half of the width of the river between the landmarks. */
export const SHORE = 28;
/** In meters: how far the water lies below the ground of the landmarks. */
export const WATER = 1.5;

/** The width and depth in meters, and where its middle is when the landmarks are spread out. */
type Plot = readonly [name: string, width: number, depth: number, x: number, z: number];

/** From west to east, on both sides of the river. The TV Tower and the City gates face each other at first. */
const NORTH = [
  ['Power station', 122, 156, -560, -190],
  ['Fire station', 72, 62, -400, -330],
  ['Reichstag', 176, 192, -210, -150],
  ['TV Tower', 92, 136, 20, -240],
  ['Town hall', 176, 164, 165, -130],
  ['Shipyard', 96, 112, 420, 0],
  ['Container terminal', 130, 136, 570, -160],
] as const satisfies readonly Plot[];
const SOUTH = [
  ['Gasometer', 122, 148, -480, 230],
  ['Storage', 112, 112, -270, 390],
  ['City gates', 134, 112, 0, 140],
  ['Apps', 140, 132, 190, 320],
  ['Workshop', 112, 80, 370, 150],
  ['Tacheles', 104, 60, 510, 340],
  // At the end, because it is empty most of the time.
  ['Unsorted', 60, 60, 660, 190],
] as const satisfies readonly Plot[];

/** The side of a plot of the files, in world units: 20 m. A landmark takes whole ones, with a street around it. */
export const CELL = 10;
const cellsOf = (meters: number): number => Math.ceil((meters * METER + 2) / CELL) * CELL;
/** Where the first plots begin: behind the water and the road along it. */
const QUAY = 30;

/** Where the middle of each landmark is when they stand side by side, and how far it moves. */
function rowOf(
  plots: readonly Plot[],
  middle: string,
): [name: string, x: readonly [number, number]][] {
  let x = 0;
  const middles = plots.map(([name, width]) => {
    const wide = cellsOf(width);
    x += wide + CELL;
    return [name, x - CELL - wide / 2] as const;
  });
  const shift = middles.find(([name]) => name === middle)?.[1] ?? 0;
  return middles.map(([name, at], i) => [name, [at - shift, (plots[i]?.[3] ?? 0) - at + shift]]);
}

/** For each landmark, where its middle is from west to east without any spread, and how much further with a spread of 1. */
export const SPREAD_X = Object.fromEntries([
  ...rowOf(NORTH, 'TV Tower'),
  ...rowOf(SOUTH, 'City gates'),
]) as Readonly<
  Record<(typeof NORTH | typeof SOUTH)[number][0], readonly [near: number, more: number]>
>;

/**
 * The ground of each landmark. `spread` is 0 when they stand side by side. They keep their order, so they never touch each
 * other, however large it is. `riverAt` is the middle of the river: the Shipyard lies on its bank.
 */
export function spreadPlots(
  spread: number,
  riverAt: (x: number) => number,
): Readonly<Record<string, Rect>> {
  const place = (
    [name, width, depth, , far]: (typeof NORTH | typeof SOUTH)[number],
    side: number,
  ): [string, Rect] => {
    const [near, more] = SPREAD_X[name];
    const [wide, deep] = [cellsOf(width), cellsOf(depth)];
    const inCells = (middle: number, size: number): number =>
      Math.round((middle - size / 2) / CELL) * CELL + size / 2;
    const x = inCells(near + spread * more, wide);
    const first = side * (QUAY + deep / 2);
    const z =
      name === 'Shipyard'
        ? riverAt(x) - (SHORE + depth / 2) * METER
        : inCells(first + spread * (far - first), deep);
    const size = { width: width * METER, depth: depth * METER };
    return [name, { x: x - size.width / 2, z: z - size.depth / 2, ...size }];
  };
  return Object.fromEntries([
    ...NORTH.map((plot) => place(plot, -1)),
    ...SOUTH.map((plot) => place(plot, 1)),
  ]);
}

/** The ground of each landmark in a small city. */
export const PLOTS = spreadPlots(0, () => 0);

/** The box around all of them. */
export const CENTER: Rect = (() => {
  const rects = Object.values(PLOTS);
  const x = Math.min(...rects.map((rect) => rect.x));
  const z = Math.min(...rects.map((rect) => rect.z));
  return {
    x,
    z,
    width: Math.max(...rects.map((rect) => rect.x + rect.width)) - x,
    depth: Math.max(...rects.map((rect) => rect.z + rect.depth)) - z,
  };
})();

/** The models that belong to no landmark, with their width, height and depth in meters. */
export const MODELS = {
  spreeBridge: [20, 9, 2 * SHORE + 16],
  pocketPark: [42, 13, 42],
} as const satisfies Record<string, Size>;

/** How deep a bridge stands in the ground, so that its ends are as high as the streets. */
const BRIDGE_DOWN = 0.5;

/** The bridges over the river. */
export const bridgesOn = (
  crossings: readonly {
    readonly x: number;
    readonly z: number;
    readonly length: number;
    readonly turn: number;
  }[],
): Piece[] =>
  crossings.map(({ x, z, length, turn }) => {
    const [wide, high] = MODELS.spreeBridge;
    const width = wide * METER;
    return {
      quarter: 'Bridges',
      model: 'spreeBridge',
      box: {
        x: x - width / 2,
        z: z - length / 2,
        width,
        depth: length,
        base: -BRIDGE_DOWN,
        height: high * METER,
      },
      turn,
      place: null,
    };
  });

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

/** How high the ground of the landmarks lies, in units of the city. */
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
