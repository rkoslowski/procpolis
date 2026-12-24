import { describe, expect, it } from 'vitest';

import { FsStore } from '../store/fs-store';
import { columns, dir, file } from '../store/testing';
import { Building } from './buildings';
import { CityLayout } from './districts';
import {
  bareOf,
  BLOCK,
  floorsOf,
  footprintOf,
  isYard,
  joinedOf,
  mergeBlock,
  MOST,
  sectionHeight,
  shapeOf,
} from './houses';
import { CELL, type Half } from './plots';

const KIB = 1024;

/** A folder with `count` texts of the same size. */
function texts(count: number, size = 3 * KIB) {
  const store = new FsStore();
  store.applyCreates(
    columns([
      dir(1, 0, '/home/me'),
      ...Array.from({ length: count }, (_, i) => file(10 + i, 1, size, `f${String(i + 10)}.txt`)),
    ]),
  );
  const layout = new CityLayout();
  layout.update(store, store.takeTouched());
  return { store, layout, rowOf: (id: number) => store.indexOf(id) ?? 0 };
}

/** The files of a house with at least four. Where the first one stands depends on the land. */
function houseOfSome(layout: CityLayout, rowOf: (id: number) => number): readonly number[] {
  const houses = Array.from({ length: 30 }, (_, i) => layout.houseOf(rowOf(10 + i)));
  const house = houses.find(({ length }) => length >= 4) ?? [];
  expect(house.length).toBeGreaterThanOrEqual(4);
  return house;
}

describe('floorsOf', () => {
  it('gives houses only to text and source code of a middle size', () => {
    const sizes = [100, 2 * KIB, 8 * KIB, 48 * KIB, 1024 * KIB, 10 * 1024 * KIB];
    expect(sizes.map((size) => floorsOf(Building.Text, size))).toEqual([0, 3, 5, 7, 10, 0]);
    expect(floorsOf(Building.Source, 9 * KIB)).toBe(5);
    expect(floorsOf(Building.Program, 9 * KIB)).toBe(0);
  });
});

describe('houses', () => {
  it('fills them one after the other', () => {
    const { layout, rowOf } = texts(30);
    const sizes = Array.from({ length: 30 }, (_, i) => layout.houseOf(rowOf(10 + i)).length);
    expect(Math.max(...sizes)).toBe(MOST);
    expect(sizes.filter((size) => size > 1).length).toBeGreaterThan(25);
  });

  it('leaves alone who is different', () => {
    const { store, layout, rowOf } = texts(30);
    const [one = 0, other = 0] = houseOfSome(layout, rowOf);
    const id = store.ids[one] ?? 0;
    store.applyCreates(columns([file(id, 1, 9 * KIB, `f${String(id)}.txt`)]));
    layout.update(store, store.takeTouched());
    expect(layout.sections[one]).toBe(0);
    expect(layout.houseOf(other)).not.toContain(one);
  });

  it('shows a bare wall where a file was, until another one comes', () => {
    const { store, layout, rowOf } = texts(30);
    const [gone = 0, ...others] = houseOfSome(layout, rowOf);
    store.applyDeletes(Uint32Array.of(store.ids[gone] ?? 0));
    layout.update(store, store.takeTouched());
    const walls = (): number =>
      others.reduce((sum, row) => sum + bareOf(layout.sections[row] ?? 0), 0);
    expect(walls()).toBeGreaterThan(0);
    store.applyCreates(columns([file(90, 1, 3 * KIB, 'new.txt')]));
    layout.update(store, store.takeTouched());
    expect(walls()).toBe(0);
    expect(layout.houseOf(rowOf(90))).toHaveLength(others.length + 1);
  });
});

describe('a file with its house all around it', () => {
  it('stands in the yard, lower than the others', () => {
    // Nine texts in a square, and programs everywhere else.
    const { layout } = texts(BLOCK);
    const { path } = layout.south;
    const isText = (step: number): boolean =>
      (path.columnOf(step) & 7) < 3 && (path.lineOf(step) & 7) < 3;
    const steps = Array.from({ length: BLOCK }, (_, step) => step);
    const half = { path, isNorth: false, used: BLOCK, file: Uint32Array.from(steps, (s) => s + 1) };
    const others = { folder: new Uint32Array(BLOCK), use: new Uint8Array(BLOCK) };
    const buildings = new Uint8Array(BLOCK + 1).fill(Building.Program);
    const floors = new Uint8Array(BLOCK + 1);
    for (const step of steps.filter(isText)) {
      buildings[step + 1] = Building.Text;
      floors[step + 1] = 5;
    }
    const yards: number[] = [];
    mergeBlock(
      { ...half, ...others } as unknown as Half,
      0,
      floors,
      buildings,
      (_, step, section) => {
        if (isYard(section)) {
          yards.push(path.columnOf(step) & 7, path.lineOf(step) & 7);
        }
      },
    );
    expect(yards).toEqual([1, 1]);
    expect(footprintOf(255)).toEqual({ x: 2.75, z: 2.75, width: 4.5, depth: 4.5 });
    expect(sectionHeight(5, 255)).toBeLessThan(sectionHeight(3, 1));
  });
});

describe('shapeOf', () => {
  it('needs 15 shapes for all neighborhoods, and turns them back into place', () => {
    const turn = (four: number): number => ((four << 1) | (four >> 3)) & 15;
    const shapes = new Set<number>();
    for (let joined = 0; joined < 256; joined++) {
      const isUseful = [0, 1, 2, 3].every(
        (i) => (joined & (16 << i)) === 0 || [i, (i + 1) % 4].every((side) => joined & (1 << side)),
      );
      if (!isUseful) {
        continue; // mergeBlock() leaves out such corners
      }
      const { shape, turns } = shapeOf(joined);
      shapes.add(shape);
      let [sides, corners] = [shape & 15, shape >> 4];
      for (let i = 0; i < turns; i++) {
        [sides, corners] = [turn(sides), turn(corners)];
      }
      expect(sides | (corners << 4)).toBe(joined);
    }
    expect(shapes.size).toBe(15);
  });
});

describe('footprintOf', () => {
  it('reaches the edge of the plot only where the house goes on', () => {
    expect(footprintOf(0b0010)).toEqual({
      x: 1.25,
      z: 1.25,
      width: CELL - 1.25,
      depth: CELL - 2.5,
    });
    expect(footprintOf(0b1111)).toEqual({ x: 0, z: 0, width: CELL, depth: CELL });
    expect(joinedOf(0b1111)).toBe(15);
  });
});
