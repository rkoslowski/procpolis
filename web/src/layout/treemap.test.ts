import { describe, expect, it } from 'vitest';

import { buildingHeight, roomFor, split, type Rect } from './treemap';

describe('treemap', () => {
  it('divides a rectangle by weight, and keeps the order', () => {
    const weights = [5, 1, 1, 8, 3, 2];
    const parts: Rect[] = [];
    split(weights, 0, weights.length, { x: 10, z: -5, width: 40, depth: 20 }, (item, rect) => {
      expect(item).toBe(parts.length);
      parts.push(rect);
    });
    parts.forEach(({ x, z, width, depth }, i) => {
      expect(width * depth).toBeCloseTo(40 * (weights[i] ?? 0));
      expect(x).toBeGreaterThanOrEqual(10);
      expect(z).toBeGreaterThanOrEqual(-5);
      expect(x + width).toBeLessThanOrEqual(50 + 1e-9);
      expect(z + depth).toBeLessThanOrEqual(15 + 1e-9);
      for (const other of parts.slice(0, i)) {
        const apart =
          other.x + other.width <= x + 1e-9 ||
          x + width <= other.x + 1e-9 ||
          other.z + other.depth <= z + 1e-9 ||
          z + depth <= other.z + 1e-9;
        expect(apart).toBe(true);
      }
    });
  });

  it('leaves at most a fifth free', () => {
    let before = 0;
    for (let count = 1; count < 5000; count++) {
      const room = roomFor(count);
      expect(room).toBeGreaterThanOrEqual(Math.max(count, before));
      expect((room - count) / room).toBeLessThanOrEqual(0.2);
      before = room;
    }
  });

  it('makes larger files taller', () => {
    expect(buildingHeight(2 ** 30)).toBeGreaterThan(buildingHeight(2 ** 20));
    expect(buildingHeight(0)).toBe(1);
    expect(buildingHeight(-5)).toBe(1);
  });
});
