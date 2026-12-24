import { describe, expect, it } from 'vitest';

import { CENTER, NORTH_EDGE, SOUTH_EDGE } from './center';
import { METER } from './landmark';
import { woodAt, woodsAround } from './surroundings';

const extent = { side: 2560, north: -1500, south: 900 };

describe('woodsAround', () => {
  it('leaves the city and the river alone', () => {
    const { groves } = woodsAround(extent);
    expect(groves.length).toBeGreaterThan(200);
    for (const { x, z } of groves) {
      const isInCity = Math.abs(x) < extent.side / 2 && z > extent.north && z < extent.south;
      const isAtRiver = z > NORTH_EDGE * METER && z < SOUTH_EDGE * METER;
      expect(isInCity || isAtRiver).toBe(false);
    }
    expect(woodAt(extent, 0, 0)).toBe(0);
    expect(woodAt(extent, 5000, 0)).toBe(0);
  });

  it('has meadows and woods, whatever the size of the city', () => {
    for (const side of [CENTER.width, 2560, 10240]) {
      const { map, texels, groves } = woodsAround({ side, north: -side / 2, south: side / 2 });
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
