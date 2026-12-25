import { describe, expect, it } from 'vitest';

import { FsStore } from '../store/fs-store';
import { columns, dir, file, type Item } from '../store/testing';
import { CityLayout } from './districts';
import { Use, type Half } from './plots';
import {
  BITS,
  borderOf,
  describePlot,
  drawMap,
  hasLamp,
  plotsAround,
  pondsOn,
  treesOn,
} from './ground';

const files = (from: number, count: number, parent: number): Item[] =>
  Array.from({ length: count }, (_, i) => file(from + i, parent, 1));

/** Three large folders, one of them with a small one inside, and one with a large park. */
function city() {
  const store = new FsStore();
  store.applyCreates(
    columns([
      dir(1, 0, '/home/me'),
      ...[2, 3, 4].flatMap((id) => [dir(id, 1), ...files(id * 1000, 150, id)]),
      dir(5, 3),
      ...files(6000, 20, 5),
      ...files(10_000, 1100, 4),
    ]),
  );
  const layout = new CityLayout();
  layout.update(store, store.takeTouched());
  return { store, layout, half: layout.south };
}

/** Empties most of a folder, and lays the city out again. What stays free there is a park. */
function cityWithPark() {
  const { store, layout, half } = city();
  const gone = Array.from({ length: 1000 }, (_, i) => 10_000 + i);
  store.applyDeletes(Uint32Array.from(gone));
  layout.update(store, store.takeTouched());
  return { store, layout, half };
}

const read = (plot: number, { at, count }: { at: number; count: number }): number =>
  (plot >>> at) & (2 ** count - 1);

const wholeMap = (layout: CityLayout, half: Half): Uint32Array => {
  const { columns: width, lines } = half.path;
  const map = new Uint32Array(width * lines);
  drawMap(layout, half, 0, half.used, map, width);
  return map;
};

const stepsOf = (half: Half, isWanted: (step: number) => boolean): number[] =>
  Array.from({ length: half.used }, (_, step) => step).filter(isWanted);

describe('the map of the ground', () => {
  it('says what each plot is, and how much its neighbors have in common with it', () => {
    const { store, layout, half } = city();
    const inner = store.indexOf(5) ?? 0;
    for (let step = 0; step < half.used; step++) {
      const plot = describePlot(layout, half, step);
      const folder = half.folder[step] ?? 0;
      expect(read(plot, BITS.use)).toBe(half.use[step]);
      expect(read(plot, BITS.level)).toBe(layout.level[folder]);
      const [column, line] = [half.path.columnOf(step), half.path.lineOf(step)];
      const next = half.stepAt(column + 1, line);
      if (folder === inner && next >= 0) {
        const isSame = half.folder[next] === inner;
        expect(read(plot, BITS.right) === read(plot, BITS.level)).toBe(isSame);
      }
    }
  });

  it('is the same whether drawn at once or change by change', () => {
    const { store, layout, half } = city();
    const map = wholeMap(layout, half);
    half.takeDirty();
    let id = 50_000;
    let steps = 0;
    for (let round = 0; round < 40; round++) {
      const parent = [2, 3, 4, 5][round % 4] ?? 2;
      if (round % 3 === 0) {
        store.applyDeletes(Uint32Array.of(parent === 5 ? 6000 + round : parent * 1000 + round));
      }
      store.applyCreates(columns([...files(id, 1 + (round % 5), parent), dir(id + 10, parent)]));
      id += 20;
      layout.update(store, store.takeTouched());
      for (const { from, to } of half.takeDirty()) {
        drawMap(layout, half, from, to, map, half.path.columns);
        steps += to - from;
      }
      expect(map).toEqual(wholeMap(layout, half));
    }
    expect(steps).toBeLessThan(half.used * 40 * 0.5);
  });
});

it('draws the border of a folder on both banks around both of its parts', () => {
  const { store, layout } = city();
  const root = store.indexOf(1) ?? 0;
  expect(layout.halvesOf(root)).toHaveLength(2);
  const lines = borderOf(layout, root);
  const isNorth = (i: number): boolean =>
    layout.terrain.isOn(true, lines[i] ?? 0, lines[i + 1] ?? 0);
  const starts = Array.from({ length: lines.length / 4 }, (_, i) => isNorth(4 * i));
  expect(starts).toContain(true);
  expect(starts).toContain(false);
});

describe('what stands on the ground', () => {
  it('has trees only where there is green, lamps only at streets', () => {
    const { half } = cityWithPark();
    const green: number[] = [Use.Street, Use.Green, Use.Park];
    const withTrees = stepsOf(half, (step) => treesOn(half, step) !== null);
    expect(withTrees.length).toBeGreaterThan(50);
    expect(withTrees.every((step) => green.includes(half.use[step] ?? 0))).toBe(true);
    const streets = stepsOf(half, (step) => half.use[step] === Use.Street);
    const lamps = stepsOf(half, (step) => hasLamp(half, step));
    expect(lamps.every((step) => streets.includes(step))).toBe(true);
    expect(lamps.length / streets.length).toBeCloseTo(0.5, 1);
  });

  it('has ponds inside of parks, without trees in them', () => {
    const { layout } = city();
    // One wide park on each bank. In a real city, that is the ground at the end of the path.
    layout.north.use.fill(Use.Park);
    layout.south.use.fill(Use.Park);
    let ponds = 0;
    for (const half of [layout.north, layout.south]) {
      for (const pond of pondsOn(half)) {
        ponds += 1;
        const [column, line] = [half.path.columnOf(pond), half.path.lineOf(pond)];
        for (let x = -1; x <= 1; x++) {
          for (let z = -1; z <= 1; z++) {
            const step = half.stepAt(column + x, line + z);
            expect(half.use[step]).toBe(Use.Park);
            expect(treesOn(half, step)).toBeNull();
          }
        }
      }
    }
    expect(ponds).toBeGreaterThan(0);
  });

  it('finds the plots around a point, on both sides of the river', () => {
    const { layout, half } = city();
    const seen: number[] = [];
    const middle = [half.xOf(half.path.columnOf(100)), half.zOf(half.path.lineOf(100))] as const;
    plotsAround(half, middle[0] + 5, middle[1] + 5, 12, (step) => seen.push(step));
    expect(seen).toContain(100);
    expect(seen.length).toBeLessThanOrEqual(25);
    let north = 0;
    plotsAround(layout.north, 0, 0, 1e6, () => (north += 1));
    // Water and what lies outside of the city are no plots.
    expect(north).toBe(
      stepsOf(layout.north, (step) => layout.north.use[step] !== Use.Nothing).length,
    );
  });
});

describe('borderOf', () => {
  it('goes all the way around the ground of a folder', () => {
    const { store, layout } = city();
    for (const id of [1, 2, 3, 5]) {
      const lines = borderOf(layout, store.indexOf(id) ?? 0);
      expect(lines.length).toBeGreaterThan(0);
      // Every corner is where an even number of lines meet, so there is no gap.
      const ends = new Map<string, number>();
      for (let i = 0; i < lines.length; i += 2) {
        const corner = `${String(lines[i])} ${String(lines[i + 1])}`;
        ends.set(corner, (ends.get(corner) ?? 0) + 1);
      }
      expect([...ends.values()].every((count) => count % 2 === 0)).toBe(true);
    }
  });
});
