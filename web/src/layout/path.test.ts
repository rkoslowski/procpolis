import { describe, expect, it } from 'vitest';

import { NOWHERE, Path } from './path';

describe('Path', () => {
  it('visits every plot of its squares once, always going on to the next one', () => {
    for (const bits of [0, 1, 2, 5]) {
      const path = new Path(bits);
      const seen = new Set<string>();
      const count = 3 * 4 ** bits;
      for (let step = 0; step < count; step++) {
        const [column, line] = [path.columnOf(step), path.lineOf(step)];
        expect(column).toBeLessThan(3 * path.side);
        expect(line).toBeLessThan(path.side);
        expect(path.stepAt(column, line)).toBe(step);
        seen.add(`${String(column)},${String(line)}`);
        if (step > 0) {
          const away =
            Math.abs(column - path.columnOf(step - 1)) + Math.abs(line - path.lineOf(step - 1));
          expect(away).toBe(1);
        }
      }
      expect(seen.size).toBe(count);
    }
  });

  it('has an edge', () => {
    const path = new Path(3);
    expect(path.stepAt(-1, 0)).toBe(NOWHERE);
    expect(path.stepAt(0, -1)).toBe(NOWHERE);
    expect(path.stepAt(0, 8)).toBe(NOWHERE);
  });
});
