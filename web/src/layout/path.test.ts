import { describe, expect, it } from 'vitest';

import { Area, BLOCK_SIDE, NOWHERE, Path, routeThrough } from './path';

/** Areas from a drawing: # is the city, ~ the bank, . outside, and a space is water. */
function draw(...lines: string[]): { wide: number; deep: number; areas: Uint8Array } {
  const areas = { '#': Area.City, '~': Area.Edge, '.': Area.Open, ' ': Area.Closed } as const;
  const all = Array.from(lines.join(''), (one) => areas[one as keyof typeof areas]);
  return { wide: lines[0]?.length ?? 0, deep: lines.length, areas: Uint8Array.from(all) };
}

const pathOn = ({ wide, deep, areas }: ReturnType<typeof draw>): Path =>
  new Path(wide, deep, routeThrough(wide, deep, areas));

/** Checks that a path visits each of its plots once, and returns how often it jumps. */
function walk(path: Path): number {
  const seen = new Set<string>();
  let jumps = 0;
  for (let step = 0; step < path.steps; step++) {
    const [column, line] = [path.columnOf(step), path.lineOf(step)];
    expect(column).toBeLessThan(path.columns);
    expect(line).toBeLessThan(path.lines);
    expect(path.stepAt(column, line)).toBe(step);
    seen.add(`${String(column)},${String(line)}`);
    if (step > 0) {
      const away =
        Math.abs(column - path.columnOf(step - 1)) + Math.abs(line - path.lineOf(step - 1));
      jumps += away === 1 ? 0 : 1;
    }
  }
  expect(seen.size).toBe(path.steps);
  return jumps;
}

/** Whether a block is part of the path. */
const has = (path: Path, column: number, line: number): boolean =>
  path.stepAt(column * BLOCK_SIDE, line * BLOCK_SIDE) !== NOWHERE;

describe('Path', () => {
  it('visits every plot once, always going on to the next one', () => {
    for (const map of [
      draw('#'),
      draw('###'),
      draw('####', '####'),
      draw('########', '########'),
    ]) {
      const path = pathOn(map);
      expect(walk(path)).toBe(0);
      expect(path.steps).toBe(map.areas.length * BLOCK_SIDE ** 2);
    }
  });

  it('has an edge', () => {
    const path = pathOn(draw('##', '##'));
    expect(path.stepAt(-1, 0)).toBe(NOWHERE);
    expect(path.stepAt(0, -1)).toBe(NOWHERE);
    expect(path.stepAt(16, 0)).toBe(NOWHERE);
    expect(path.stepAt(0, 16)).toBe(NOWHERE);
  });
});

describe('routeThrough', () => {
  it('goes along the edge of a city of any shape, instead of jumping', () => {
    const map = draw(
      '..##....',
      '.####.#.',
      '.######.',
      '########',
      '########',
      '.#######',
      '..####..',
      '...##...',
    );
    const path = pathOn(map);
    expect(walk(path)).toBe(0);
    map.areas.forEach((area, place) => {
      if (area === Area.City) {
        expect(has(path, place % map.wide, Math.floor(place / map.wide))).toBe(true);
      }
    });
  });

  it('never leads through water, and jumps only where there is no other way', () => {
    const apart = pathOn(draw('## ##', '## ##'));
    expect(walk(apart)).toBe(1);
    expect([0, 1].some((line) => has(apart, 2, line))).toBe(false);
  });

  it('takes the bank along where it lies beside the path', () => {
    const path = pathOn(draw('####', '####', '~~~~', '....'));
    expect(walk(path)).toBe(0);
    expect([0, 1, 2, 3].every((column) => has(path, column, 2))).toBe(true);
    expect([0, 1, 2, 3].some((column) => has(path, column, 3))).toBe(false);
  });

  it('is empty without a city', () => {
    const { wide, deep, areas } = draw('..', '..');
    expect(routeThrough(wide, deep, areas)).toEqual([]);
  });
});
