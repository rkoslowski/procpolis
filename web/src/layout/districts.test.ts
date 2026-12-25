import { describe, expect, it, vi } from 'vitest';

import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { FsStore, GROUND } from '../store/fs-store';
import { columns, dir, file, type Item } from '../store/testing';
import { bareOf, isYard, joinedOf, MOST, NEIGHBORS } from './houses';
import { boxOf, CityLayout, pickRow, type Hit } from './districts';
import { CELL, Use, type Half } from './plots';
import { NOWHERE } from './path';
import { Soil } from './terrain';
import { hitBox, type Ray } from './treemap';
import { finish } from './work';

/** Lays out a store from scratch. */
function fresh(store: FsStore): CityLayout {
  const layout = new CityLayout();
  layout.update(
    store,
    Array.from({ length: store.rowCount - 1 }, (_, i) => i + 1),
  );
  return layout;
}

function storeWith(items: readonly Item[]): FsStore {
  const store = new FsStore();
  store.applyCreates(columns(items));
  return store;
}

/** A repeatable pseudo-random number generator. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

/** A tree with nested directories, empty ones and two roots. Item i has id i + 1. */
function randomTree(count: number, random: () => number, dirShare = 0.2): Item[] {
  const dirs = [1, 2];
  const items = [dir(1, 0, '/usr'), dir(2, 0, '/home/me')];
  for (let id = 3; id <= count; id++) {
    // Some folders are much larger than others.
    const parent = dirs[Math.floor(random() ** 2 * dirs.length)] ?? 1;
    if (random() < dirShare) {
      items.push(dir(id, parent));
      dirs.push(id);
    } else {
      // Mostly text and source code, which form houses.
      const name = `f${String(id)}.${['txt', 'c', 'txt', 'mp3'][id % 4] ?? ''}`;
      items.push(file(id, parent, 2 ** (10 + random() * 14), name));
    }
  }
  return items;
}

const files = (from: number, count: number, parent: number): Item[] =>
  Array.from({ length: count }, (_, i) => file(from + i, parent, 1));

const isAlive = (store: FsStore, row: number): boolean =>
  store.kinds[row] !== EntityKind.Unknown && row !== GROUND;
const parentOf = (store: FsStore, row: number): number =>
  store.indexOf(store.parents[row] ?? 0) ?? GROUND;

/** The plots next to a step: beside it, and at its corners. */
function neighbors(half: Half, step: number): { beside: number[]; corners: number[] } {
  const [column, line] = [half.path.columnOf(step), half.path.lineOf(step)];
  const at = (list: readonly (readonly [number, number])[]) =>
    list.map(([x, z]) => half.path.stepAt(column + x, line + z)).filter((next) => next !== NOWHERE);
  return {
    beside: at([
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ]),
    corners: at([
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]),
  };
}

/** What is wrong with the houses. */
function checkHouses(store: FsStore, layout: CityLayout): string[] {
  const problems: string[] = [];
  for (const half of [layout.north, layout.south]) {
    for (let step = 0; step < half.used; step++) {
      const row = half.file[step] ?? 0;
      const section = layout.sections[row] ?? 0;
      if (row === 0 || section === 0) {
        continue;
      }
      const house = layout.houseOf(row);
      const [first = 0] = house;
      const isAlike = house.every(
        (other) =>
          parentOf(store, other) === parentOf(store, first) &&
          layout.buildings[other] === layout.buildings[first] &&
          (layout.height[other] === layout.height[first] ||
            [other, first].some((one) => isYard(layout.sections[one] ?? 0))) &&
          layout.floors[other] === layout.floors[first],
      );
      const isWhole = house.every((other) => layout.houseOf(other).length === house.length);
      if (!isAlike || !isWhole || house.length > MOST || layout.floors[row] === 0) {
        problems.push(`the house of ${String(row)}`);
      }
      // Where the house goes on, the walls meet.
      const box = boxOf(layout, row);
      NEIGHBORS.slice(0, 4).forEach(([x, z], bit) => {
        const line = half.path.lineOf(step) + (half.isNorth ? -z : z);
        const next = half.stepAt(half.path.columnOf(step) + x, line);
        if ((joinedOf(section) & (1 << bit)) !== 0) {
          const beside = half.file[next] ?? 0;
          const other = boxOf(layout, beside);
          const isTouching =
            isYard(section) || isYard(layout.sections[beside] ?? 0)
              ? true // a house in the yard stands free
              : x === 0
                ? z * (other.z - box.z) === (z > 0 ? box.depth : other.depth)
                : x * (other.x - box.x) === (x > 0 ? box.width : other.width);
          if (!isTouching || !house.includes(beside)) {
            problems.push(`a gap next to ${String(row)}`);
          }
        }
        if ((bareOf(section) & (1 << bit)) !== 0 && half.use[next] !== Use.Lot) {
          problems.push(`a bare wall of ${String(row)} without a lot`);
        }
      });
    }
  }
  return problems;
}

/** Everything that has to be true for a city at any time. Returns how many folders lie in pieces. */
function check(store: FsStore, layout: CityLayout): number {
  let files = 0;
  const problems: string[] = [];
  const demand = (isTrue: boolean, what: string): void => {
    if (!isTrue) {
      problems.push(what);
    }
  };
  let pieces = 0;
  for (let row = 1; row < store.rowCount; row++) {
    const box = boxOf(layout, row);
    if (!isAlive(store, row)) {
      demand(box.width === 0 && layout.start[row] === NOWHERE, `${String(row)} is gone`);
      continue;
    }
    const half = layout.halfOf(row);
    const parent = parentOf(store, row);
    const step = layout.start[row] ?? NOWHERE;
    demand(step !== NOWHERE && step < half.used, `${String(row)} has a plot`);
    for (const side of layout.halvesOf(row)) {
      const isWithParent = parent === GROUND || layout.halvesOf(parent).includes(side);
      demand(isWithParent, `${String(row)} is on a bank of its folder`);
    }
    const [x, z] = [half.xOf(half.path.columnOf(step)), half.zOf(half.path.lineOf(step))];
    if (parent !== GROUND) {
      const outer = boxOf(layout, parent);
      demand(
        box.x >= outer.x &&
          box.z >= outer.z &&
          box.x + box.width <= outer.x + outer.width &&
          box.z + box.depth <= outer.z + outer.depth,
        `the box of ${String(row)} is inside that of ${String(parent)}`,
      );
      demand((layout.top[parent] ?? 0) >= (layout.top[row] ?? 0), 'the top is the highest');
    }
    if (store.kinds[row] !== EntityKind.Dir) {
      files += 1;
      demand(half.file[step] === row && half.use[step] === Use.File, `${String(row)} is there`);
      const soil = layout.terrain.soilAt(x, z, half.isNorth);
      // The city consists of whole blocks, so it can reach a little beyond its outline.
      const isFree = soil === Soil.Land || soil === Soil.Outside;
      demand(isFree, `${String(row)} is on free land, on its side of the river`);
      demand(layout.isBuilt(x + 1, z + 1), `${String(row)} is found at its place`);
      demand(half.folder[step] === parent, `${String(row)} is on the ground of its folder`);
      demand(box.x >= x && box.x + box.width <= x + CELL, 'inside its plot');
      demand(box.z >= z && box.z + box.depth <= z + CELL, 'inside its plot');
      continue;
    }
    // Its ground is connected, and inside that of its parent. A corner of the river or a notch in the edge of the
    // city may lie in between: these plots are on its piece of the path, but nobody's ground.
    const isNothing = (side: Half, at: number): boolean =>
      side.use[at] === Use.Nothing &&
      (layout.level[side.folder[at] ?? 0] ?? 0) >= (layout.level[row] ?? 0);
    for (const side of layout.halvesOf(row)) {
      const [from, to] = layout.rangeOf(row, side);
      const ground = new Set<number>();
      for (let at = from; at < to; at++) {
        if (isNothing(side, at)) {
          ground.add(at);
        } else if (layout.isOn(side, at, row)) {
          ground.add(at);
          demand(parent === GROUND || layout.isOn(side, at, parent), `${String(row)} is inside`);
        }
      }
      const open = [from];
      ground.delete(from);
      for (const at of open) {
        for (const next of neighbors(side, at).beside) {
          if (ground.delete(next)) {
            open.push(next);
          }
        }
      }
      // What is left can only be a street, or green next to one.
      const isCut = [...ground].some((at) => side.district[at] !== -1);
      pieces += isCut && ![...open].every((at) => side.district[at] === -1) ? 1 : 0;
    }
  }
  problems.push(...checkHouses(store, layout));
  expect(problems).toEqual([]);
  const built = [layout.north, layout.south].flatMap((half) =>
    Array.from(half.file.subarray(0, half.used)).filter((row) => row !== 0),
  );
  expect(built.length).toBe(files);
  expect(new Set(built).size).toBe(files);
  return pieces;
}

/** What each step is used for, by the ids of files and folders. */
const plan = (store: FsStore, layout: CityLayout): string[] =>
  [layout.north, layout.south].flatMap((half) =>
    Array.from({ length: half.used }, (_, step) => {
      const [folder, file] = [half.folder[step] ?? 0, half.file[step] ?? 0];
      return [half.use[step], store.ids[folder], store.ids[file], layout.sections[file]].join();
    }),
  );

describe('CityLayout', () => {
  it('gives each file a plot of its own on the connected ground of its folder', () => {
    let pieces = 0;
    for (let seed = 1; seed <= 25; seed++) {
      const store = storeWith(randomTree(1200, randomFrom(seed), seed % 2 === 0 ? 0.2 : 0.05));
      pieces += check(store, fresh(store));
    }
    expect(pieces).toBe(0);
  });

  /** The files on one bank. */
  const filesOn = (half: Half): number[] =>
    [...half.file.subarray(0, half.used)].filter((row) => row !== 0);

  it('cuts the line of folders near its middle, with those of the system first', () => {
    const roots = [
      '/usr',
      '/tmp',
      '/dev/shm',
      '/',
      '/var/home/me',
      '/home/me',
      '/data',
      '/media/x',
    ];
    const store = storeWith(
      roots.flatMap((path, i) => [dir(i + 1, 0, path), file(100 + i, i + 1, 1)]),
    );
    const layout = fresh(store);
    check(store, layout);
    const isNorth = (i: number): boolean => {
      const file = store.indexOf(100 + i) ?? 0;
      return layout.terrain.fromRiver(layout.x[file] ?? 0, layout.z[file] ?? 0) < 0;
    };
    expect(roots.filter((_, i) => isNorth(i))).toEqual(['/usr', '/tmp', '/dev/shm', '/']);
  });

  it('gives both banks about the same, however large the system is', () => {
    for (const [system, own] of [
      [9000, 500],
      [500, 9000],
      [9000, 0],
      [4000, 5000],
    ] as const) {
      const store = storeWith([
        dir(1, 0, '/usr'),
        dir(2, 0, '/home/me'),
        ...[system, own].flatMap((count, i) =>
          Array.from({ length: count / 100 }, (_, k) => 1000 * (i + 1) + k).flatMap((id) => [
            dir(id, i + 1),
            ...files(id * 100, 100, id),
          ]),
        ),
      ]);
      const layout = fresh(store);
      // Now and then a street cuts off a corner of a folder, and no other plan is found in time.
      expect(check(store, layout)).toBeLessThan(2);
      const share = filesOn(layout.north).length / (system + own);
      expect(share).toBeGreaterThan(0.44);
      expect(share).toBeLessThan(0.56);
      // Only the folder on the cut has ground on both banks.
      const rows = Array.from({ length: store.rowCount - 1 }, (_, i) => i + 1);
      expect(rows.filter((row) => layout.halvesOf(row).length > 1).length).toBeLessThan(2);
    }
  });

  it('finds a place on some bank for each of many new roots', () => {
    const store = storeWith([dir(1, 0, '/usr'), ...files(10, 50, 1)]);
    const layout = fresh(store);
    store.takeTouched();
    store.applyCreates(
      columns(
        ['/tmp', '/home/me', '/data'].flatMap((path, i) => [
          dir(200 + i, 0, path),
          ...files(1000 + 100 * i, 30, 200 + i),
        ]),
      ),
    );
    layout.update(store, store.takeTouched());
    expect(check(store, layout)).toBe(0);
    expect(filesOn(layout.south).length).toBeGreaterThan(29);
  });

  it('gives the same city whatever the arrival order', () => {
    const items = randomTree(800, randomFrom(3));
    const forward = storeWith(items);
    const backward = storeWith([...items].reverse());
    expect(plan(backward, fresh(backward))).toEqual(plan(forward, fresh(forward)));
  });

  it('has a street between any two large folders', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const layout = fresh(storeWith(randomTree(1500, randomFrom(seed), 0.04)));
      let streets = 0;
      for (const half of [layout.north, layout.south]) {
        for (let step = 0; step < half.used; step++) {
          streets += half.use[step] === Use.Street ? 1 : 0;
          const district = half.district[step];
          if (district === -1) {
            continue;
          }
          const { beside, corners } = neighbors(half, step);
          for (const next of [...beside, ...corners]) {
            expect([district, -1]).toContain(half.district[next]);
          }
        }
      }
      expect(streets).toBeGreaterThan(20);
    }
  });

  it('keeps all rules through thousands of changes, and tells which boxes are different', () => {
    let pieces = 0;
    let checks = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const random = randomFrom(seed);
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
      const alive = new Map(randomTree(400, random).map((item) => [item.id, item]));
      const store = storeWith([...alive.values()]);
      const layout = new CityLayout();
      // What a scene would draw if it only ever listened to the rows reported as changed.
      const drawn = new Map<number, object>();
      const update = () => {
        for (const row of layout.update(store, store.takeTouched())) {
          drawn.set(row, boxOf(layout, row));
        }
      };
      update();
      let nextId = 10_000;
      const isInside = (id: number, ancestor: number): boolean =>
        id === ancestor || (id !== 0 && isInside(alive.get(id)?.parent ?? 0, ancestor));
      const put = (item: Item) => {
        alive.set(item.id, item);
        store.applyCreates(columns([item]));
      };

      for (let step = 0; step < 60; step++) {
        for (let i = 0; i < 1 + random() * 12; i++) {
          const dirs = [...alive.values()].filter((item) => item.kind === EntityKind.Dir);
          const parent = pick(dirs)?.id ?? 0;
          const victim = pick([...alive.values()].filter((item) => item.parent !== 0));
          const action = random();
          if (action < 0.45 || victim === undefined) {
            const id = nextId++;
            put(
              random() < 0.3
                ? dir(id, parent)
                : file(id, parent, random() * 1e6, `n${String(id)}.${id % 3 === 0 ? 'c' : 'txt'}`),
            );
          } else if (action < 0.55) {
            put({ ...victim, size: random() * 1e6 });
          } else if (action < 0.78) {
            if (!isInside(parent, victim.id)) {
              put({ ...victim, parent, name: `m${String(Math.floor(random() * 1e6))}` });
            }
          } else {
            const gone = [...alive.keys()].filter((id) => isInside(id, victim.id));
            store.applyDeletes(Uint32Array.from(gone));
            gone.forEach((id) => alive.delete(id));
          }
        }
        update();
        pieces += check(store, layout);
        checks += 1;
        expect(layout.entries[GROUND]).toBe(alive.size);
        for (let row = 1; row < store.rowCount; row++) {
          expect(drawn.get(row) ?? boxOf(layout, 0)).toEqual(boxOf(layout, row));
        }
      }
      const tidy = finish(CityLayout.build(store));
      const scratch = fresh(store);
      expect(plan(store, tidy)).toEqual(plan(store, scratch));
      expect(tidy.side).toBe(scratch.side);
    }
    expect(checks).toBe(720);
    // Rarely, a street cuts a folder in two, and none of a few attempts avoids it.
    expect(pieces).toBeLessThan(4);
  });

  it('can be built while files come and go', () => {
    const random = randomFrom(5);
    const items = randomTree(20_000, random, 0.1);
    const store = storeWith(items);
    store.takeTouched();
    const work = CityLayout.build(store);
    let nextId = 100_000;
    let pauses = 0;
    let step = work.next();
    for (; step.done !== true; step = work.next()) {
      pauses += 1;
      // A new folder with a file, one that takes over an old folder, and a file that goes.
      const [old, gone] = [1, 2].map(() => 3 + Math.floor(random() * 19_000));
      const folder = nextId++;
      const other = items[(old ?? 3) - 1];
      store.applyCreates(columns([dir(folder, 1), file(nextId++, folder)]));
      if (other !== undefined && store.indexOf(other.id) !== undefined) {
        store.applyCreates(columns([{ ...other, parent: folder }]));
      }
      if (items[(gone ?? 3) - 1]?.kind === EntityKind.File) {
        store.applyDeletes(Uint32Array.of(gone ?? 3));
      }
    }
    expect(pauses).toBeGreaterThan(10);
    const layout = step.value;
    layout.update(store, store.takeTouched());
    check(store, layout);
    expect(layout.entries[GROUND]).toBe(store.size);
  });

  it('says that it is crowded instead of laying out a large part in a hurry', () => {
    const store = storeWith([dir(1, 0, '/home/me'), dir(2, 1), ...files(10, 70_000, 2)]);
    const layout = finish(CityLayout.build(store));
    store.takeTouched();
    store.applyCreates(columns(files(100_000, 200, 2)));
    layout.update(store, store.takeTouched(), true);
    expect(layout.isCrowded).toBe(false); // parks have room for them
    for (const from of [110_000, 120_000]) {
      store.applyCreates(columns(files(from, 8000, 2)));
      layout.update(store, store.takeTouched(), true);
    }
    expect(layout.isCrowded).toBe(true);
    const next = finish(CityLayout.build(store));
    expect(next.isCrowded).toBe(false);
    check(store, next);
  });

  it('gives up in a hurry instead of trying each of many full folders', () => {
    const folders = Array.from({ length: 40 }, (_, i) => 3 + i);
    const store = storeWith([
      dir(1, 0, '/home/me'),
      dir(2, 1),
      ...folders.map((id) => dir(id, 2)),
      ...folders.flatMap((id) => files(id * 10_000, 1000, id)),
    ]);
    const layout = finish(CityLayout.build(store));
    store.takeTouched();
    store.applyCreates(columns(folders.flatMap((id) => files(id * 10_000 + 5000, 600, id))));
    const again = vi.spyOn(layout as unknown as { layAgain: () => boolean }, 'layAgain');
    layout.update(store, store.takeTouched(), true);
    expect(layout.isCrowded).toBe(true);
    expect(again.mock.calls.length).toBeLessThan(5);
  });

  it('moves nobody when there is room for a new file', () => {
    // Room for ten.
    const store = storeWith([
      dir(1, 0, '/r'),
      dir(2, 1),
      dir(3, 1),
      file(20, 3),
      ...files(10, 9, 2),
    ]);
    const layout = new CityLayout();
    layout.update(store, store.takeTouched());
    store.applyCreates(columns([{ ...file(10, 2), size: 9999 }]));
    const ground = layout.groundChanges;
    expect(layout.update(store, store.takeTouched())).toEqual([store.indexOf(10)]);
    expect(layout.groundChanges).toBe(ground); // taller, but where it was
    store.applyCreates(columns([file(19, 2)]));
    expect(layout.update(store, store.takeTouched())).toEqual([store.indexOf(19)]);
    expect(layout.groundChanges).toBeGreaterThan(ground);
  });

  it('moves nobody in a steady city, even if a file finds no plot', () => {
    const store = storeWith([
      dir(1, 0, '/r'),
      dir(2, 1),
      dir(3, 1),
      ...files(10, 9, 2),
      file(50, 3),
    ]);
    const layout = finish(CityLayout.build(store));
    store.takeTouched();
    const startOf = (id: number): number => layout.start[store.indexOf(id) ?? 0] ?? 0;
    const staying = [13, 14, 15, 16, 17, 18, 50];
    const before = staying.map(startOf);
    const update = (): unknown => layout.update(store, store.takeTouched(), true, true);
    store.applyDeletes(Uint32Array.of(10, 11, 12));
    update();
    store.applyCreates(columns([file(60, 3), file(61, 3), file(62, 3), file(63, 3)]));
    store.applyCreates(columns([file(10, 2), file(11, 2), file(12, 2)]));
    update();
    expect(staying.map(startOf)).toEqual(before);
    expect([10, 11, 12].map(startOf)).not.toContain(NOWHERE); // there is a lot for each who was there before
    expect([60, 61, 62, 63].map(startOf)).toContain(NOWHERE);
    expect(layout.isCrowded).toBe(false);
  });

  it('leaves a bare lot where a file was, and the next new one takes it', () => {
    const store = storeWith([dir(1, 0, '/r'), dir(2, 1), ...files(10, 8, 2)]);
    const layout = new CityLayout();
    layout.update(store, store.takeTouched());
    const row = store.indexOf(14) ?? 0;
    const [half, step] = [layout.halfOf(row), layout.start[row] ?? 0];
    store.applyDeletes(Uint32Array.of(14));
    expect(layout.update(store, store.takeTouched())).toEqual([row]);
    expect(half.use[step]).toBe(Use.Lot);
    store.applyCreates(columns([file(99, 2)]));
    layout.update(store, store.takeTouched());
    expect(layout.start[store.indexOf(99) ?? 0]).toBe(step);
    expect(half.use[step]).toBe(Use.File);
  });

  it('moves nothing outside of a large folder that still has room', () => {
    const large = [2, 3, 4].flatMap((id) => [
      dir(id, 1),
      ...[1, 2, 3].flatMap((k) => [
        dir(id * 10 + k, id),
        ...files(id * 1000 + k * 100, 40, id * 10 + k),
      ]),
    ]);
    const store = storeWith([dir(1, 0, '/home/me'), ...large]);
    const layout = new CityLayout();
    layout.update(store, store.takeTouched());
    store.applyCreates(columns(files(9000, 3, 31))); // room for 40, so it is full
    const moved = layout.update(store, store.takeTouched());
    expect(moved.length).toBeGreaterThan(3);
    const isInside = (row: number): boolean =>
      row === store.indexOf(3) || (row !== GROUND && isInside(parentOf(store, row)));
    expect(moved.every(isInside)).toBe(true);
    check(store, layout);
  });

  it('counts everything inside a directory', () => {
    const layout = fresh(storeWith([dir(1, 0, '/r'), dir(2, 1), file(3, 2), file(4, 2)]));
    expect([...layout.entries.subarray(0, 5)]).toEqual([4, 3, 2, 0, 0]);
  });

  it('survives an empty store and directories that contain each other', () => {
    expect(new CityLayout().update(new FsStore(), [])).toEqual([]);
    const store = storeWith([dir(1, 0, '/r'), dir(2, 3), dir(3, 2), file(4, 3)]);
    const layout = fresh(store);
    expect(layout.width[2]).toBe(0);
    // Once the loop is gone, they appear.
    store.takeTouched();
    store.applyCreates(columns([dir(2, 1)]));
    layout.update(store, store.takeTouched());
    expect(check(store, layout)).toBe(0);
  });
});

describe('pickRow', () => {
  it('finds the same building as testing every box', () => {
    const random = randomFrom(11);
    const items = randomTree(700, random);
    const store = storeWith(items);
    const layout = fresh(store);
    let hits = 0;
    for (let i = 0; i < 3000; i++) {
      const half = i % 2 === 0 ? layout.north : layout.south;
      const { x, z, width, depth } = half.ground;
      const at = (from: number, size: number): number => from + (random() * 1.2 - 0.1) * size;
      const origin = { x: at(x, width), y: 60 + random() * 200, z: at(z, depth) };
      // To some plot of the city: around it are water and meadows.
      const step = Math.floor(random() * half.used);
      const goal = {
        x: half.xOf(half.path.columnOf(step)) + random() * CELL,
        z: half.zOf(half.path.lineOf(step)) + random() * CELL,
      };
      const ray: Ray = {
        origin,
        direction: { x: goal.x - origin.x, y: -origin.y, z: goal.z - origin.z },
      };
      let best: Hit | null = null;
      for (const { id, kind } of items) {
        const distance = kind === EntityKind.File ? hitBox(boxOf(layout, id), ray) : Infinity;
        if (distance < (best?.distance ?? Infinity)) {
          best = { row: id, distance }; // in a new store, row and id are the same
        }
      }
      const found = pickRow(layout, ray);
      if (best === null) {
        expect(found === null || store.kinds[found.row] === EntityKind.Dir).toBe(true);
      } else {
        hits += 1;
        expect(found).toEqual(best);
      }
    }
    expect(hits).toBeGreaterThan(700);
  });

  it('finds the folder on whose ground a point lies', () => {
    const store = storeWith(randomTree(500, randomFrom(5)));
    const layout = fresh(store);
    for (const half of [layout.north, layout.south]) {
      for (let step = 0; step < half.used; step++) {
        if (layout.sections[half.file[step] ?? 0] !== 0 || half.use[step] === Use.Nothing) {
          continue; // walls can reach the edge of the plot, and nothing is on the water
        }
        const x = half.xOf(half.path.columnOf(step)) + 0.5; // next to the house
        const z = half.zOf(half.path.lineOf(step)) + 0.5;
        const hit = pickRow(layout, { origin: { x, y: 99, z }, direction: { x: 0, y: -1, z: 0 } });
        expect(hit?.row ?? GROUND).toBe(half.folder[step]);
      }
    }
  });

  it('misses when the ray points at the sky', () => {
    const layout = fresh(storeWith([dir(1, 0, '/r'), file(2, 1)]));
    const up = { origin: { x: 0, y: 100, z: 0 }, direction: { x: 0.1, y: 1, z: 0.1 } };
    expect(pickRow(layout, up)).toBeNull();
  });
});
