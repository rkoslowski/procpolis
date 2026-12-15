import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';

// Interim layout: every directory with files is a district of its own, its files stand on a square
// grid inside it, ordered by name so that the same tree always gives the same city. Districts stand
// in rows, like text. The nested, stable treemap (ADR 0008) replaces this in the next step.
// Pure TypeScript, no DOM, so it can run in a Worker.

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
  const filesByDirectory = new Map<number, number[]>();
  for (let i = 0; i < store.count; i++) {
    const directory = indexById.get(store.parents[i] ?? 0);
    if (store.kinds[i] === EntityKind.File && directory !== undefined) {
      const siblings = filesByDirectory.get(directory) ?? [];
      siblings.push(i);
      filesByDirectory.set(directory, siblings);
    }
  }
  const plots = [...filesByDirectory.entries()]
    .sort(([a], [b]) => byName(store.names)(a, b))
    .map(([directory, files]) => {
      const columns = Math.ceil(Math.sqrt(files.length));
      const rows = Math.ceil(files.length / columns);
      const width = columns * CELL + 2 * MARGIN;
      const depth = rows * CELL + 2 * MARGIN;
      return { directory, files: files.sort(byName(store.names)), columns, width, depth };
    });
  const area = plots.reduce((sum, p) => sum + (p.width + GAP) * (p.depth + GAP), 0);
  const cityWidth = Math.sqrt(area);

  const districts: Lot[] = [];
  const buildings: Building[] = [];
  let x = -cityWidth / 2;
  let z = -cityWidth / 2;
  let rowDepth = 0;
  for (const { directory, files, columns, width, depth } of plots) {
    if (x > -cityWidth / 2 && x + width > cityWidth / 2) {
      x = -cityWidth / 2;
      z += rowDepth + GAP;
      rowDepth = 0;
    }
    districts.push({ entity: directory, x: x + width / 2, z: z + depth / 2, width, depth });
    files.forEach((file, n) => {
      buildings.push({
        entity: file,
        x: x + MARGIN + (n % columns) * CELL + CELL / 2,
        z: z + MARGIN + Math.floor(n / columns) * CELL + CELL / 2,
        width: FOOTPRINT,
        depth: FOOTPRINT,
        height: buildingHeight(store.sizes[file] ?? 0),
      });
    });
    x += width + GAP;
    rowDepth = Math.max(rowDepth, depth);
  }
  return { districts, buildings };
}
