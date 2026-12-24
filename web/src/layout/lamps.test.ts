import { describe, expect, it } from 'vitest';

import { LAMP_STEP, lampsOn } from './lamps';

const street = { x: 0, z: 0, width: 100, depth: 5, base: 2 };
const here = { x: 0, y: 2, z: 0 };

describe('lampsOn', () => {
  it('puts lamps on alternating sides, next to the street', () => {
    const lamps = lampsOn([street], here, 1000, 100);
    expect(lamps).toHaveLength(Math.round(100 / LAMP_STEP));
    lamps.forEach(({ x, y, z }, i) => {
      expect(x).toBeCloseTo((i + 0.5) * LAMP_STEP);
      expect(y).toBe(2);
      expect(z > 5).toBe(i % 2 === 0);
      expect(z > 0 && z < 5).toBe(false);
    });
  });

  it('takes the nearest streets first, and only so many', () => {
    const far = { ...street, z: 300 };
    expect(lampsOn([far, street], here, 1000, 4).every(({ z }) => z < 10)).toBe(true);
    expect(lampsOn([far, street], here, 1000, 4)).toHaveLength(4);
    expect(lampsOn([far, street], here, 200, 100)).toHaveLength(6);
    expect(lampsOn([far], here, 200, 100)).toEqual([]);
  });

  it('follows a street from the back to the front', () => {
    const lamps = lampsOn([{ x: 0, z: 0, width: 5, depth: 40, base: 0 }], here, 1000, 100);
    expect(lamps.map(({ z }) => z)).toEqual([8, 24]);
  });
});
