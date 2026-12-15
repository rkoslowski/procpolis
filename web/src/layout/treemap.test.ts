import { describe, expect, it } from 'vitest';

import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { buildingHeight, layoutCity, pickRow, type CityLayout, type LayoutInput } from './treemap';

interface Item {
  id: number;
  parent: number;
  kind: EntityKind;
  size: number;
  name: string;
}

function input(items: Item[]): LayoutInput {
  return {
    count: items.length,
    ids: Uint32Array.from(items.map((e) => e.id)),
    parents: Uint32Array.from(items.map((e) => e.parent)),
    kinds: Uint8Array.from(items.map((e) => e.kind)),
    sizes: Float64Array.from(items.map((e) => e.size)),
    names: items.map((e) => e.name),
  };
}

const dir = (id: number, parent: number, name = `d${String(id)}`): Item => ({
  id,
  parent,
  kind: EntityKind.Dir,
  size: 0,
  name,
});
const file = (id: number, parent: number, size = 1024, name = `f${String(id)}`): Item => ({
  id,
  parent,
  kind: EntityKind.File,
  size,
  name,
});

/** A repeatable pseudo-random tree with nested directories, empty ones and two roots. */
function randomTree(count: number, seed: number): { items: Item[]; random: () => number } {
  let state = seed;
  const random = () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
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
  return { items, random };
}

const at = (column: Float32Array, row: number) => column[row] ?? NaN;

function box(layout: CityLayout, row: number) {
  const x = at(layout.x, row);
  const z = at(layout.z, row);
  return { x, z, right: x + at(layout.width, row), front: z + at(layout.depth, row) };
}

describe('layoutCity', () => {
  it('puts every entity inside its directory and keeps siblings apart', () => {
    const { items } = randomTree(600, 7);
    const layout = layoutCity(input(items));
    const slack = 0.01; // the columns are float32
    items.forEach((item, row) => {
      const own = box(layout, row);
      expect(own.right).toBeGreaterThan(own.x);
      expect(own.front).toBeGreaterThan(own.z);
      if (item.parent !== 0) {
        const parent = box(layout, item.parent - 1);
        expect(own.x).toBeGreaterThanOrEqual(parent.x - slack);
        expect(own.z).toBeGreaterThanOrEqual(parent.z - slack);
        expect(own.right).toBeLessThanOrEqual(parent.right + slack);
        expect(own.front).toBeLessThanOrEqual(parent.front + slack);
        expect(at(layout.base, row)).toBeGreaterThan(at(layout.base, item.parent - 1));
      }
      items.forEach((other, otherRow) => {
        if (otherRow > row && other.parent === item.parent) {
          const b = box(layout, otherRow);
          const apart =
            own.right <= b.x + slack ||
            b.right <= own.x + slack ||
            own.front <= b.z + slack ||
            b.front <= own.z + slack;
          expect(apart).toBe(true);
        }
      });
    });
  });

  it('gives the same city whatever the arrival order', () => {
    const { items } = randomTree(300, 3);
    const plan = (list: Item[]) => {
      const layout = layoutCity(input(list));
      return new Map(list.map((item, row) => [item.id, box(layout, row)]));
    };
    expect(plan([...items].reverse())).toEqual(plan(items));
  });

  it('moves nothing outside a directory that gains one file', () => {
    // 5 files become 6: both round up to 8, so no weight changes.
    const files = [10, 11, 12, 13, 14].map((id) => file(id, 2));
    const items = [dir(1, 0, '/r'), dir(2, 1), dir(3, 1), file(20, 3), ...files];
    const before = layoutCity(input(items));
    const after = layoutCity(input([...items, file(15, 2)]));
    items.forEach((_, row) => {
      expect(box(after, row)).toEqual(box(before, row));
    });
  });

  it('counts everything inside a directory', () => {
    const layout = layoutCity(input([dir(1, 0, '/r'), dir(2, 1), file(3, 2), file(4, 2)]));
    expect([...layout.entries]).toEqual([3, 2, 0, 0, 4]);
  });

  it('makes larger files taller', () => {
    expect(buildingHeight(2 ** 30)).toBeGreaterThan(buildingHeight(2 ** 20));
    expect(buildingHeight(0)).toBe(1);
    expect(buildingHeight(-5)).toBe(1);
  });

  it('survives an empty store and directories that contain each other', () => {
    expect(layoutCity(input([])).count).toBe(0);
    const layout = layoutCity(input([dir(1, 0, '/r'), dir(2, 3), dir(3, 2)]));
    expect(layout.width[1]).toBe(0);
  });
});

describe('pickRow', () => {
  it('finds the same row as testing every box', () => {
    const { items, random } = randomTree(500, 11);
    const layout = layoutCity(input(items));
    // Every row as a lone child of the ground: pickRow then degenerates to a full search.
    const flat: CityLayout = {
      ...layout,
      childStart: Uint32Array.from({ length: layout.count + 2 }, (_, i) =>
        i === layout.count + 1 ? layout.count : 0,
      ),
      childRows: Uint32Array.from({ length: layout.count }, (_, i) => i),
      top: layout.base.map((base, row) => base + at(layout.height, row)),
    };
    let hits = 0;
    for (let i = 0; i < 2000; i++) {
      const origin = {
        x: (random() - 0.5) * 2 * layout.side,
        y: 80 + random() * 200,
        z: (random() - 0.5) * 2 * layout.side,
      };
      const ray = {
        origin,
        direction: {
          x: (random() - 0.5) * layout.side - origin.x,
          y: -origin.y,
          z: (random() - 0.5) * layout.side - origin.z,
        },
      };
      const found = pickRow(layout, ray);
      expect(found).toBe(pickRow(flat, ray));
      hits += found === null ? 0 : 1;
    }
    expect(hits).toBeGreaterThan(1000);
  });

  it('misses when the ray points at the sky', () => {
    const layout = layoutCity(input([dir(1, 0, '/r'), file(2, 1)]));
    const up = { origin: { x: 0, y: 100, z: 0 }, direction: { x: 0.1, y: 1, z: 0.1 } };
    expect(pickRow(layout, up)).toBeNull();
  });
});
