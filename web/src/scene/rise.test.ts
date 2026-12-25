import { describe, expect, it } from 'vitest';

import type { Box } from '../layout/treemap';
import { isSamePlace, riseTo } from './rise';

const box = (x: number, height: number, width = 5): Box => ({
  ...{ x, z: 3, width, depth: 5 },
  ...{ base: 0, height },
});
const NOTHING = box(0, 0, 0);

describe('how houses rise', () => {
  it('starts below the ground with a new house', () => {
    const [when, depth] = riseTo(NOTHING, box(1, 10), 7) ?? [0, 0];
    expect(when).toBe(7);
    expect(depth).toBeGreaterThanOrEqual(1);
  });

  it('does the same with a house that moved', () => {
    expect(riseTo(box(9, 10), box(1, 10), 7)).toEqual(riseTo(NOTHING, box(1, 10), 7));
  });

  it('begins at the old height when a file grows or shrinks', () => {
    expect(riseTo(box(1, 5), box(1, 10), 7)).toEqual([7, 0.5]);
    expect(riseTo(box(1, 10), box(1, 5), 7)).toEqual([7, -1]);
  });

  it('leaves everything else alone', () => {
    expect(riseTo(box(1, 10), box(1, 10), 7)).toBeNull();
    expect(riseTo(box(1, 10), NOTHING, 7)).toBeNull();
    expect(riseTo(NOTHING, NOTHING, 7)).toBeNull();
    expect(riseTo(NOTHING, box(1, 0), 7)).toBeNull(); // a folder is ground
  });

  it('knows that nothing stands nowhere', () => {
    expect(isSamePlace({ ...NOTHING, x: 1 }, box(1, 10))).toBe(false);
    expect(isSamePlace(box(1, 5), box(1, 10))).toBe(true);
  });
});
