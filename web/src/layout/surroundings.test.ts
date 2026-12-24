import { describe, expect, it } from 'vitest';

import { woodAt, woodsAround } from './surroundings';
import { Half, Use } from './plots';
import { spreadFor, Terrain } from './terrain';
import { finish } from './work';

const cityOf = (plots: number) => {
  const terrain = Terrain.for(spreadFor(plots), 0.7 * plots, 0.3 * plots);
  const halves = [new Half(true), new Half(false)];
  for (const half of halves) {
    finish(half.reset(terrain));
    half.use.fill(Use.Park);
  }
  const isBuilt = (x: number, z: number): boolean =>
    halves.some((half) => half.stepAt(half.columnAt(x), half.lineAt(z)) >= 0);
  return { side: Math.max(...halves.map(({ ground }) => ground.width)), terrain, isBuilt };
};
const extent = cityOf(60_000);

describe('woodsAround', () => {
  it('leaves the city and the river alone', () => {
    const { terrain } = extent;
    const { groves } = woodsAround(extent);
    expect(groves.length).toBeGreaterThan(200);
    for (const { x, z } of groves) {
      expect(terrain.fromCity(x, z)).toBeGreaterThan(0);
      expect(Math.abs(terrain.fromRiver(x, z))).toBeGreaterThan(terrain.shoreAt(x));
      expect(extent.isBuilt(x, z)).toBe(false);
    }
    expect(woodAt(extent, 0, 0)).toBe(0);
    expect(woodAt(extent, 5000, terrain.riverAt(5000))).toBe(0);
  });

  it('has meadows and woods, whatever the size of the city', () => {
    for (const plots of [500, 60_000, 900_000]) {
      const { map, texels, groves } = woodsAround(cityOf(plots));
      expect(map).toHaveLength(texels * texels);
      const wooded = map.filter((dense) => dense > 127).length / map.length;
      expect(wooded).toBeGreaterThan(0.2);
      expect(wooded).toBeLessThan(0.7);
      expect(groves.length).toBeLessThanOrEqual(1500);
    }
  });

  it('is the same land at every visit', () => {
    expect(woodsAround(extent)).toEqual(woodsAround(extent));
  });
});
