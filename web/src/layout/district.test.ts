import { describe, expect, it } from 'vitest';

import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { buildingHeight, layoutCity, type LayoutInput } from './district';

function input(
  entities: { id: number; parent: number; kind: EntityKind; size: number; name: string }[],
): LayoutInput {
  return {
    count: entities.length,
    ids: Uint32Array.from(entities.map((e) => e.id)),
    parents: Uint32Array.from(entities.map((e) => e.parent)),
    kinds: Uint8Array.from(entities.map((e) => e.kind)),
    sizes: Float64Array.from(entities.map((e) => e.size)),
    names: entities.map((e) => e.name),
  };
}

const root = { id: 1, parent: 0, kind: EntityKind.Dir, size: 0, name: 'demo' };
const small = { id: 2, parent: 1, kind: EntityKind.File, size: 1024, name: 'small.txt' };
const medium = { id: 3, parent: 1, kind: EntityKind.File, size: 2 ** 20, name: 'medium.bin' };
const large = { id: 4, parent: 1, kind: EntityKind.File, size: 2 ** 30, name: 'large.iso' };
const demo = [root, small, medium, large];

/** Building positions by file name. */
function positions(entities: typeof demo): Map<string, [number, number]> {
  const layout = layoutCity(input(entities));
  return new Map(layout.buildings.map((b) => [entities[b.entity]?.name ?? '', [b.x, b.z]]));
}

describe('layoutCity', () => {
  it('puts every file of a root directory into its district', () => {
    const layout = layoutCity(input(demo));
    expect(layout.districts).toHaveLength(1);
    expect(layout.buildings).toHaveLength(3);
    const district = layout.districts[0];
    for (const b of layout.buildings) {
      expect(Math.abs(b.x - (district?.x ?? 0))).toBeLessThan((district?.width ?? 0) / 2);
      expect(Math.abs(b.z - (district?.z ?? 0))).toBeLessThan((district?.depth ?? 0) / 2);
    }
  });

  it('orders buildings by name, whatever the arrival order', () => {
    expect(positions([root, large, small, medium])).toEqual(positions(demo));
    expect(positions([medium, root, large, small])).toEqual(positions(demo));
  });

  it('makes larger files taller', () => {
    expect(buildingHeight(2 ** 30)).toBeGreaterThan(buildingHeight(2 ** 20));
    expect(buildingHeight(2 ** 20)).toBeGreaterThan(buildingHeight(1024));
    expect(buildingHeight(0)).toBe(1);
    expect(buildingHeight(-5)).toBe(1);
  });

  it('gives nested directories their own districts, without overlaps', () => {
    const sub = { id: 5, parent: 1, kind: EntityKind.Dir, size: 0, name: 'sub' };
    const inner = Array.from({ length: 7 }, (_, i) => ({
      ...small,
      id: 10 + i,
      parent: 5,
      name: `inner${String(i)}`,
    }));
    const { districts, buildings } = layoutCity(input([...demo, sub, ...inner]));
    expect(districts).toHaveLength(2);
    expect(buildings).toHaveLength(3 + 7);
    const [a, b] = districts;
    if (a === undefined || b === undefined) {
      return;
    }
    const apartX = Math.abs(a.x - b.x) >= (a.width + b.width) / 2;
    const apartZ = Math.abs(a.z - b.z) >= (a.depth + b.depth) / 2;
    expect(apartX || apartZ).toBe(true);
  });

  it('handles an empty store', () => {
    expect(layoutCity(input([]))).toEqual({ districts: [], buildings: [] });
  });
});
