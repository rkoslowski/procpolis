import type { Terrain } from './terrain';

// The land around the city: where its woods are. Pure TypeScript, no DOM and no Three.js.

/** Texels along each side of the map of the woods. */
const TEXELS = 256;
/** How far the map reaches from the middle, in sides of the city. */
const REACH = 3;
/** Woods with real trees are at most this many, the nearest to the city first. The others are only painted. */
const GROVES = 1500;
/** How wide a piece of wood is. Its trees are as large as those in the city. */
export const GROVE = 40;
/** Meadow between the last houses and the first trees, and along the river. */
const CLEARING = 25;
/** Most of the city reaches less than this beyond its outline: it consists of whole blocks. */
const EDGE = 110;

/** The land of a city, and how wide the city is. */
export interface Extent {
  readonly side: number;
  readonly terrain: Pick<Terrain, 'fromCity' | 'fromRiver' | 'shoreAt'>;
  /** Whether the city has a plot at this point. */
  readonly isBuilt: (x: number, z: number) => boolean;
}

export interface Grove {
  readonly x: number;
  readonly z: number;
  /** From 0 to 1, for its angle and height. */
  readonly chance: number;
}

export interface Woods {
  /** How dense the wood is, from 0 to 255, by row from north to south. */
  readonly map: Uint8Array<ArrayBuffer>;
  readonly texels: number;
  /** The map covers this far from the middle in all four directions. */
  readonly reach: number;
  readonly groves: readonly Grove[];
}

/** A number from 0 to 1 for two whole numbers. */
function chanceAt(x: number, z: number): number {
  let hash = Math.imul(x, 0x27d4eb2d) ^ Math.imul(z, 0x165667b1);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  return ((hash ^ (hash >>> 13)) >>> 0) / 2 ** 32;
}

/** Hills and valleys from 0 to 1, about one unit apart. */
function noise(x: number, z: number): number {
  const [i, j] = [Math.floor(x), Math.floor(z)];
  const ease = (t: number): number => t * t * (3 - 2 * t);
  const [u, v] = [ease(x - i), ease(z - j)];
  const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
  return mix(
    mix(chanceAt(i, j), chanceAt(i + 1, j), u),
    mix(chanceAt(i, j + 1), chanceAt(i + 1, j + 1), u),
    v,
  );
}

/** How far a point is from the houses, and from the river. */
const distanceTo = ({ terrain }: Extent, x: number, z: number): number =>
  Math.min(terrain.fromCity(x, z) - EDGE, Math.abs(terrain.fromRiver(x, z)) - terrain.shoreAt(x));

/** Whether a piece of wood would reach into the city. Its paths can lead further out than its outline. */
const isInCity = ({ isBuilt }: Extent, x: number, z: number): boolean =>
  [-1, 0, 1].some((i) => [-1, 0, 1].some((j) => isBuilt(x + (i * GROVE) / 2, z + (j * GROVE) / 2)));

/** How dense the wood is at a point, from 0 to 1. */
export function woodAt(extent: Extent, x: number, z: number): number {
  const scale = extent.side / 8;
  const hills =
    0.65 * noise(x / scale, z / scale) + 0.35 * noise((x / scale) * 3.1, (z / scale) * 3.1);
  const dense = Math.min(1, Math.max(0, (hills - 0.47) * 12));
  const away = (distanceTo(extent, x, z) - CLEARING) / CLEARING;
  return dense * Math.min(1, Math.max(0, away));
}

export function woodsAround(extent: Extent): Woods {
  const { side } = extent;
  const reach = side * REACH;
  const map = new Uint8Array(TEXELS * TEXELS);
  const at = (i: number): number => ((i + 0.5) / TEXELS) * 2 * reach - reach;
  for (let j = 0; j < TEXELS; j++) {
    for (let i = 0; i < TEXELS; i++) {
      map[j * TEXELS + i] = Math.round(255 * woodAt(extent, at(i), at(j)));
    }
  }

  const groves: (Grove & { readonly away: number })[] = [];
  const belt = Math.min(0.5 * side, 700);
  const most = Math.ceil((side / 2 + belt) / GROVE);
  for (let j = -most; j < most; j++) {
    for (let i = -most; i < most; i++) {
      const chance = chanceAt(i, j);
      const x = (i + 0.3 + 0.4 * chance) * GROVE;
      const z = (j + 0.3 + 0.4 * chanceAt(j, i)) * GROVE;
      const away = distanceTo(extent, x, z);
      const isWood = away > 0 && away < belt && woodAt(extent, x, z) > 0.5;
      if (isWood && !isInCity(extent, x, z)) {
        groves.push({ x, z, chance, away });
      }
    }
  }
  groves.sort((a, b) => a.away - b.away);
  return { map, texels: TEXELS, reach, groves: groves.slice(0, GROVES) };
}
