import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';

// M0 layout: every root directory is a district, its files stand on a square grid inside it,
// ordered by name so that the same tree always gives the same city. Nested directories and the
// stable treemap arrive in M1 (ADR 0008). Pure TypeScript, no DOM, so it can run in a Worker.

const CELL = 10;
const FOOTPRINT = 6;
const MARGIN = 4;
const GAP = 12;

/** The store fields the layout reads. FsStore has them; tests can pass plain objects. */
export interface LayoutInput {
  readonly count: number;
  readonly ids: Uint32Array;
  readonly parents: Uint32Array;
  readonly kinds: Uint8Array;
  readonly sizes: Float64Array;
  readonly names: readonly string[];
}

/** A footprint on the ground, centered on (x, z). */
export interface Lot {
  readonly entity: number; // index into the store
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
}

export interface Building extends Lot {
  readonly height: number;
}

export interface CityLayout {
  readonly districts: readonly Lot[];
  readonly buildings: readonly Building[];
}

/** Height grows with log(size), so a 1 GiB file is taller than a 1 KiB one without dwarfing it. */
export function buildingHeight(size: number): number {
  return 1 + 2 * Math.log2(1 + Math.max(0, size) / 1024);
}

function byName(names: readonly string[]) {
  // Code-unit order, not localeCompare: the layout must not depend on the browser's locale.
  return (a: number, b: number): number => {
    const left = names[a] ?? '';
    const right = names[b] ?? '';
    return left < right ? -1 : left > right ? 1 : a - b;
  };
}

export function layoutCity(store: LayoutInput): CityLayout {
  const indexById = new Map<number, number>();
  for (let i = 0; i < store.count; i++) {
    indexById.set(store.ids[i] ?? 0, i);
  }
  const roots: number[] = [];
  const filesByParent = new Map<number, number[]>();
  for (let i = 0; i < store.count; i++) {
    const parent = store.parents[i] ?? 0;
    if (store.kinds[i] === EntityKind.Dir && !indexById.has(parent)) {
      roots.push(i);
    } else if (store.kinds[i] === EntityKind.File) {
      const siblings = filesByParent.get(parent) ?? [];
      siblings.push(i);
      filesByParent.set(parent, siblings);
    }
  }
  roots.sort(byName(store.names));

  const districts: Lot[] = [];
  const buildings: Building[] = [];
  let cursor = 0;
  for (const root of roots) {
    const files = (filesByParent.get(store.ids[root] ?? 0) ?? []).sort(byName(store.names));
    const columns = Math.max(1, Math.ceil(Math.sqrt(files.length)));
    const rows = Math.max(1, Math.ceil(files.length / columns));
    const width = columns * CELL + 2 * MARGIN;
    const depth = rows * CELL + 2 * MARGIN;
    districts.push({ entity: root, x: cursor + width / 2, z: 0, width, depth });
    files.forEach((file, n) => {
      buildings.push({
        entity: file,
        x: cursor + MARGIN + (n % columns) * CELL + CELL / 2,
        z: -depth / 2 + MARGIN + Math.floor(n / columns) * CELL + CELL / 2,
        width: FOOTPRINT,
        depth: FOOTPRINT,
        height: buildingHeight(store.sizes[file] ?? 0),
      });
    });
    cursor += width + GAP;
  }

  // Center the city on the origin.
  const shift = cursor > 0 ? (cursor - GAP) / 2 : 0;
  return {
    districts: districts.map((d) => ({ ...d, x: d.x - shift })),
    buildings: buildings.map((b) => ({ ...b, x: b.x - shift })),
  };
}
