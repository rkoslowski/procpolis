import { describe, expect, it } from 'vitest';

import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { FsStore, GROUND } from '../store/fs-store';
import { columns, dir, file, type Item } from '../store/testing';
import { CENTER } from './center';
import { buildingHeight, CityLayout, pickRow, roomFor, STREET, type Boxes } from './treemap';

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
function randomTree(count: number, random: () => number): Item[] {
  const dirs = [1, 2];
  const items = [dir(1, 0, '/a'), dir(2, 0, '/b')];
  for (let id = 3; id <= count; id++) {
    const parent = dirs[Math.floor(random() * dirs.length)] ?? 1;
    if (random() < 0.2) {
      items.push(dir(id, parent));
      dirs.push(id);
    } else {
      items.push(file(id, parent, 2 ** (random() * 30)));
    }
  }
  return items;
}

const at = (column: Float32Array, row: number) => column[row] ?? NaN;

function box(layout: CityLayout, row: number) {
  const x = at(layout.x, row);
  const z = at(layout.z, row);
  return { x, z, right: x + at(layout.width, row), front: z + at(layout.depth, row) };
}

/** Everything the layout says about each entity, by id. */
function plan(store: FsStore, layout: CityLayout) {
  const result = new Map<number, object>();
  for (let row = 1; row < store.rowCount; row++) {
    if (store.kinds[row] !== EntityKind.Unknown) {
      result.set(store.ids[row] ?? 0, {
        vacant: layout.vacant.get(row),
        streets: layout.streets.get(row),
        ...box(layout, row),
        base: layout.base[row],
        height: layout.height[row],
        top: layout.top[row],
        entries: layout.entries[row],
      });
    }
  }
  return result;
}

describe('CityLayout', () => {
  it('puts every entity inside its directory and keeps siblings apart', () => {
    const items = randomTree(600, randomFrom(7));
    const layout = fresh(storeWith(items));
    const slack = 0.01; // the columns are float32
    for (const item of items) {
      const own = box(layout, item.id); // in a new store, row and id are the same
      expect(own.right).toBeGreaterThan(own.x);
      expect(own.front).toBeGreaterThan(own.z);
      if (item.parent !== 0) {
        const parent = box(layout, item.parent);
        expect(own.x).toBeGreaterThanOrEqual(parent.x - slack);
        expect(own.z).toBeGreaterThanOrEqual(parent.z - slack);
        expect(own.right).toBeLessThanOrEqual(parent.right + slack);
        expect(own.front).toBeLessThanOrEqual(parent.front + slack);
        expect(at(layout.base, item.id)).toBeGreaterThan(at(layout.base, item.parent));
      }
      for (const other of items) {
        if (other.id > item.id && other.parent === item.parent) {
          const b = box(layout, other.id);
          const apart =
            own.right <= b.x + slack ||
            b.right <= own.x + slack ||
            own.front <= b.z + slack ||
            b.front <= own.z + slack;
          expect(apart).toBe(true);
        }
      }
    }
  });

  it('puts the system behind the center and everything else in front of it', () => {
    const roots = [
      '/usr',
      '/tmp',
      '/dev/shm',
      '/',
      '/var/home/me',
      '/home/me',
      '/run/media/me/disk',
      '/data',
    ];
    const store = storeWith(
      roots.flatMap((path, i) => [dir(i + 1, 0, path), file(100 + i, i + 1, 1)]),
    );
    const layout = fresh(store);
    const behind = roots.filter((_, i) => box(layout, i * 2 + 1).front <= CENTER.z);
    const before = roots.filter((_, i) => box(layout, i * 2 + 1).z >= CENTER.z + CENTER.depth);
    expect(behind).toEqual(['/usr', '/tmp', '/dev/shm', '/']);
    expect(before).toEqual(['/var/home/me', '/home/me', '/run/media/me/disk', '/data']);
  });

  it('moves nothing of one half when the other grows, as long as the city stays as wide', () => {
    const items = [dir(1, 0, '/usr'), dir(2, 0, '/home/me')];
    const files = (from: number, count: number, parent: number) =>
      Array.from({ length: count }, (_, i) => file(from + i, parent, 1));
    const store = storeWith([...items, ...files(10, 60, 1), ...files(100, 10, 2)]);
    const layout = fresh(store);
    store.takeTouched();
    const { side } = layout;
    const before = box(layout, 1);
    const depth = layout.halves.own.depth;
    store.applyCreates(columns(files(200, 20, 2)));
    layout.update(store, store.takeTouched());
    expect(layout.side).toBe(side);
    expect(layout.halves.own.depth).toBeGreaterThan(depth);
    expect(box(layout, 1)).toEqual(before);
  });

  it('gives the same city whatever the arrival order', () => {
    const items = randomTree(300, randomFrom(3));
    const forward = storeWith(items);
    const backward = storeWith([...items].reverse());
    expect(plan(backward, fresh(backward))).toEqual(plan(forward, fresh(forward)));
  });

  it('is the same after many small updates as when laid out from scratch', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const random = randomFrom(seed);
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
      const alive = new Map(randomTree(150, random).map((item) => [item.id, item]));
      const store = storeWith([...alive.values()]);
      const layout = new CityLayout();
      // What a scene would draw if it only ever listened to the rows reported as changed.
      const drawn = new Map<number, object>();
      const update = () => {
        for (const row of layout.update(store, store.takeTouched())) {
          drawn.set(row, box(layout, row));
        }
      };
      update();
      let nextId = 1000;
      const isInside = (id: number, ancestor: number): boolean =>
        id === ancestor || (id !== 0 && isInside(alive.get(id)?.parent ?? 0, ancestor));
      const put = (item: Item) => {
        alive.set(item.id, item);
        store.applyCreates(columns([item]));
      };

      for (let step = 0; step < 80; step++) {
        for (let i = 0; i < 1 + random() * 4; i++) {
          const dirs = [...alive.values()].filter((item) => item.kind === EntityKind.Dir);
          const parent = pick(dirs)?.id ?? 0;
          const victim = pick([...alive.values()].filter((item) => item.parent !== 0));
          const action = random();
          if (action < 0.35 || victim === undefined) {
            put(random() < 0.3 ? dir(nextId++, parent) : file(nextId++, parent, random() * 1e6));
          } else if (action < 0.5) {
            put({ ...victim, size: random() * 1e6 });
          } else if (action < 0.75) {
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
        const scratch = fresh(store);
        expect(plan(store, layout)).toEqual(plan(store, scratch));
        expect(layout.side).toBe(scratch.side);
        expect(layout.entries[GROUND]).toBe(alive.size);
        for (let row = 1; row < store.rowCount; row++) {
          expect(drawn.get(row)).toEqual(box(scratch, row)); // free rows have no size
        }
      }
    }
  });

  it('moves nothing outside a directory that gains one file', () => {
    // 9 files become 10: there is room for 10, so no weight changes.
    const files = [10, 11, 12, 13, 14, 15, 16, 17, 18].map((id) => file(id, 2));
    const store = storeWith([dir(1, 0, '/r'), dir(2, 1), dir(3, 1), file(20, 3), ...files]);
    const layout = new CityLayout();
    layout.update(store, store.takeTouched());
    const ground = layout.groundChanges;
    store.applyCreates(columns([{ ...file(10, 2), size: 9999 }]));
    layout.update(store, store.takeTouched());
    expect(layout.groundChanges).toBe(ground); // taller, but where it was
    store.applyCreates(columns([file(19, 2)]));
    expect(layout.update(store, store.takeTouched())).toEqual([store.indexOf(19)]);
    expect(layout.groundChanges).toBe(ground + 1);
  });

  it('knows the free ground of a directory', () => {
    const nine = storeWith([dir(1, 0), ...Array.from({ length: 9 }, (_, i) => file(2 + i, 1))]);
    const layout = fresh(nine);
    const { from, to, columns: wide = 1 } = layout.vacant.get(1) ?? {};
    expect(from).toBe(9);
    expect(to).toBeGreaterThanOrEqual(10); // room for one more, and full rows
    expect((to ?? 0) % wide).toBe(0);
    nine.takeTouched();
    nine.applyDeletes(Uint32Array.from({ length: 9 }, (_, i) => 2 + i));
    layout.update(nine, nine.takeTouched());
    expect(layout.vacant.size).toBe(0); // no files, no grid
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

  it('puts streets between large parts of a folder, and nothing on them', () => {
    const files = (from: number, count: number, parent: number) =>
      Array.from({ length: count }, (_, i) => file(from + i, parent, 1));
    const items = [
      dir(1, 0, '/home/me'),
      ...[2, 3, 4, 5].flatMap((id) => [dir(id, 1), ...files(id * 1000, 200, id)]),
      dir(6, 1),
      ...files(9000, 3, 6),
    ];
    const store = storeWith(items);
    const layout = fresh(store);
    const streets = layout.streets.get(1) ?? [];
    expect(streets.length).toBeGreaterThanOrEqual(3);
    expect(layout.streets.get(6)).toBeUndefined(); // too small
    const whole = box(layout, 1);
    const slack = 0.01;
    for (const { x, z, width, depth, base } of streets) {
      expect(Math.min(width, depth)).toBe(STREET);
      expect(base).toBeGreaterThan(at(layout.base, 1));
      expect(x).toBeGreaterThanOrEqual(whole.x - slack);
      expect(x + width).toBeLessThanOrEqual(whole.right + slack);
      expect(z).toBeGreaterThanOrEqual(whole.z - slack);
      expect(z + depth).toBeLessThanOrEqual(whole.front + slack);
      for (const { id } of items.slice(1)) {
        const other = box(layout, store.indexOf(id) ?? 0);
        const apart =
          other.right <= x + slack ||
          other.x >= x + width - slack ||
          other.front <= z + slack ||
          other.z >= z + depth - slack;
        expect(apart).toBe(true);
      }
    }
  });

  it('counts everything inside a directory', () => {
    const layout = fresh(storeWith([dir(1, 0, '/r'), dir(2, 1), file(3, 2), file(4, 2)]));
    expect([...layout.entries.subarray(0, 5)]).toEqual([4, 3, 2, 0, 0]);
  });

  it('makes larger files taller', () => {
    expect(buildingHeight(2 ** 30)).toBeGreaterThan(buildingHeight(2 ** 20));
    expect(buildingHeight(0)).toBe(1);
    expect(buildingHeight(-5)).toBe(1);
  });

  it('survives an empty store and directories that contain each other', () => {
    expect(new CityLayout().update(new FsStore(), [])).toEqual([]);
    const store = storeWith([dir(1, 0, '/r'), dir(2, 3), dir(3, 2)]);
    const layout = fresh(store);
    expect(layout.width[2]).toBe(0);
    // Once the loop is gone, they appear.
    store.takeTouched();
    store.applyCreates(columns([dir(2, 1)]));
    layout.update(store, store.takeTouched());
    expect(plan(store, layout)).toEqual(plan(store, fresh(store)));
  });
});

describe('pickRow', () => {
  it('finds the same row as testing every box', () => {
    const random = randomFrom(11);
    const items = randomTree(500, random);
    const layout = fresh(storeWith(items));
    // Every row as a lone child of the ground: pickRow then degenerates to a full search.
    const rows = items.map((item) => item.id);
    const flat: Boxes = {
      x: layout.x,
      z: layout.z,
      width: layout.width,
      depth: layout.depth,
      base: layout.base,
      height: layout.height,
      top: layout.base.map((base, row) => base + at(layout.height, row)),
      children: (parent) => (parent === GROUND ? rows : []),
    };
    // All of its roots are the user's own, so they lie in front of the center.
    const middle = layout.halves.own.z + layout.halves.own.depth / 2;
    let hits = 0;
    for (let i = 0; i < 2000; i++) {
      const origin = {
        x: (random() - 0.5) * 2 * layout.side,
        y: 80 + random() * 200,
        z: middle + (random() - 0.5) * 2 * layout.side,
      };
      const ray = {
        origin,
        direction: {
          x: (random() - 0.5) * layout.side - origin.x,
          y: -origin.y,
          z: middle + (random() - 0.5) * layout.side - origin.z,
        },
      };
      const found = pickRow(layout, ray);
      expect(found).toEqual(pickRow(flat, ray));
      hits += found === null ? 0 : 1;
    }
    expect(hits).toBeGreaterThan(1000);
  });

  it('misses when the ray points at the sky', () => {
    const layout = fresh(storeWith([dir(1, 0, '/r'), file(2, 1)]));
    const up = { origin: { x: 0, y: 100, z: 0 }, direction: { x: 0.1, y: 1, z: 0.1 } };
    expect(pickRow(layout, up)).toBeNull();
  });
});
