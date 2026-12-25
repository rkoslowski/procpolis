import { describe, expect, it } from 'vitest';

import type { Part } from '../protocol/recording';
import { marksOf } from './marks';

const part = (at: number, events: number, crashes = 0, isKeyframe = false): Part => ({
  ...{ from: 0, to: 0, tick: 0n, date: 0, isEnd: isKeyframe },
  ...{ at, events, crashes, isKeyframe },
});

describe('marksOf', () => {
  it('shows when it was busy, and when a program crashed', () => {
    const marks = marksOf([part(0, 0), part(100, 1), part(500, 5000), part(1000, 0, 2)], 10);
    expect(marks.map(({ height }) => height > 0)).toEqual(
      [0, 1, 0, 0, 0, 1, 0, 0, 0, 0].map(Boolean),
    );
    expect(marks[5]?.height).toBe(1);
    expect(marks[1]?.height).toBeGreaterThan(0.05); // one program next to a build
    expect(marks.map(({ crashes }) => crashes)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 2]);
  });

  it('leaves out the full state, which says what is there', () => {
    const marks = marksOf([part(0, 9999, 0, true), part(500, 0), part(1000, 9999, 0, true)], 4);
    expect(marks.every(({ height }) => height === 0)).toBe(true);
  });

  it('has nothing to show for a recording without any length', () => {
    expect(marksOf([], 3)).toEqual(Array(3).fill({ height: 0, crashes: 0 }));
    expect(marksOf([part(0, 5)], 3).every(({ height }) => height === 0)).toBe(true);
  });
});
