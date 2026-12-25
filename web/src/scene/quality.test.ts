import { describe, expect, it } from 'vitest';

import { FULL, Pictures, ratioFor, SIMPLE } from './quality';

describe('ratioFor', () => {
  it('is that of the screen in full quality, up to 2', () => {
    expect(ratioFor(FULL, 1600, 900, 1)).toBe(1);
    expect(ratioFor(FULL, 1600, 900, 1.5)).toBe(1.5);
    expect(ratioFor(FULL, 400, 800, 3)).toBe(2);
  });

  it('is lower on a large canvas in simple quality, but never too low', () => {
    expect(ratioFor(SIMPLE, 1000, 1000, 2)).toBe(1);
    expect(ratioFor(SIMPLE, 3840, 2160, 2)).toBe(0.75);
    expect(ratioFor(SIMPLE, 400, 800, 3)).toBeCloseTo(1.77, 2);
    expect(ratioFor(SIMPLE, 200, 200, 1)).toBe(1); // no more than the screen has
    expect(ratioFor(SIMPLE, 0, 0, 1)).toBe(1);
  });
});

describe('Pictures', () => {
  /** Whether it ever says that the computer is slow. */
  const isSlow = (times: readonly number[]): boolean => {
    const pictures = new Pictures();
    let now = 0;
    return times.map((time) => pictures.add((now += time))).some((slow) => slow);
  };
  const many = (count: number, time: number): number[] => Array<number>(count).fill(time);

  it('knows a slow computer after about a hundred pictures', () => {
    expect(isSlow(many(200, 60))).toBe(true);
    expect(isSlow(many(50, 60))).toBe(false);
    expect(isSlow(many(8, 1500))).toBe(true); // that is long enough to wait
    expect(isSlow(many(1000, 17))).toBe(false);
  });

  it('forgives a few late pictures, and a page that was hidden', () => {
    const some = Array.from({ length: 1000 }, (_, i) => (i % 3 === 0 ? 200 : 17));
    expect(isSlow(some)).toBe(false);
    expect(isSlow(many(500, 5000))).toBe(false);
  });

  it('starts again after a pause', () => {
    const pictures = new Pictures();
    for (let i = 0; i < 300; i++) {
      expect(pictures.add(i * 60)).toBe(false);
      pictures.pause();
    }
  });
});
