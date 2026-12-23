import { describe, expect, it } from 'vitest';

import { parkOn, TREE_GROUPS, treesOn } from './parks';
import type { Rect, Vacant } from './treemap';

const ground = (columns: number, from: number, to: number): Vacant => ({
  x: 5,
  z: -40,
  base: 1,
  cellWidth: 10,
  cellDepth: 11,
  columns,
  from,
  to,
});

const contains = (outer: Rect, { x, z, width, depth }: Rect): boolean =>
  x >= outer.x - 1e-6 &&
  z >= outer.z - 1e-6 &&
  x + width <= outer.x + outer.width + 1e-6 &&
  z + depth <= outer.z + outer.depth + 1e-6;

describe('parks', () => {
  it('is only a lawn with trees while it is small', () => {
    const vacant = ground(4, 9, 16);
    const park = parkOn(vacant);
    expect(park.lawns).toHaveLength(2); // the rest of a row, and a full row
    expect(park.pond).toBeNull();
    expect(park.paths).toEqual([]);
    for (let cell = 9; cell < 16; cell++) {
      expect(treesOn(vacant, park, cell)).toBeGreaterThanOrEqual(0);
      expect(treesOn(vacant, park, cell)).toBeLessThan(TREE_GROUPS);
    }
  });

  it('has nothing where nothing is free', () => {
    expect(parkOn(ground(4, 16, 16))).toEqual({ lawns: [], paths: [], pond: null });
  });

  it('has a pond and paths once it is large, and no trees in the water', () => {
    const vacant = ground(40, 400, 800);
    const park = parkOn(vacant);
    const [lawn] = park.lawns;
    const { pond } = park;
    if (lawn === undefined || pond === null) {
      throw new Error('no park');
    }
    expect(contains(lawn, pond)).toBe(true);
    expect(park.paths.length).toBeGreaterThan(4);
    for (const path of park.paths) {
      expect(path.width).toBeGreaterThan(0);
      expect(path.depth).toBeGreaterThan(0);
      expect(contains(lawn, path)).toBe(true);
    }
    const groups = Array.from({ length: 400 }, (_, i) => treesOn(vacant, park, 400 + i));
    const trees = groups.filter((group) => group !== null);
    expect(trees.length).toBeGreaterThan(150);
    const middle = [pond.x + pond.width / 2, pond.z + pond.depth / 2] as const;
    const cell =
      Math.floor((middle[1] - vacant.z) / 11) * 40 + Math.floor((middle[0] - vacant.x) / 10);
    expect(treesOn(vacant, park, cell)).toBeNull();
  });

  it('looks the same at every visit', () => {
    expect(parkOn(ground(40, 400, 800))).toEqual(parkOn(ground(40, 400, 800)));
  });
});
