import { describe, expect, it } from 'vitest';

import { AFTERNOON, daytimeAt } from './daytime';

const hours = Array.from({ length: 97 }, (_, i) => i / 4);

describe('daytimeAt', () => {
  it('has the sun of the afternoon in the southwest, at full strength', () => {
    const { sun, from, strength, day, low, isNight } = daytimeAt(AFTERNOON);
    const length = Math.hypot(0.52, 0.62, 0.6);
    [-0.52, 0.62, 0.6].forEach((value, i) => {
      expect(sun[i]).toBeCloseTo(value / length, 9);
    });
    expect([from, strength, day, low, isNight]).toEqual([sun, 1, 1, 0, false]);
  });

  it('rises in the east and sets in the west', () => {
    expect(daytimeAt(8).sun[0]).toBeGreaterThan(0);
    expect(daytimeAt(18).sun[0]).toBeLessThan(0);
    expect(daytimeAt(1).isNight).toBe(true);
    expect(daytimeAt(1).day).toBe(0);
    expect(daytimeAt(13).isNight).toBe(false);
  });

  it('never has light from below, and none jumps from one place to another', () => {
    for (const hour of hours) {
      const { from, strength } = daytimeAt(hour);
      expect(Math.hypot(...from)).toBeCloseTo(1, 9);
      expect(from[1]).toBeGreaterThan(-0.05);
      const next = daytimeAt(hour + 0.01);
      if (next.isNight !== daytimeAt(hour).isNight) {
        expect(Math.max(strength, next.strength)).toBeLessThan(0.02);
      }
    }
  });

  it('is the same a day later or earlier', () => {
    for (const hour of hours) {
      expect(daytimeAt(hour + 24).day).toBeCloseTo(daytimeAt(hour).day, 9);
      expect(daytimeAt(hour - 24).day).toBeCloseTo(daytimeAt(hour).day, 9);
    }
  });
});
