import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';

// The city plan (ADR 0008): an ordered treemap. A directory is a rectangle that contains the
// rectangles of its subdirectories and a grid with its files. Children keep their name order and
// weights are rounded up to powers of two, so a single new file doesn't rearrange the city.
// Pure TypeScript, no DOM and no Three.js, so it can move into a Web Worker.

/** Ground per file, in world units, before borders. */
const CELL = 10;
/** Share of its grid cell a building covers. */
const FOOTPRINT = 0.7;
/** Thickness of a directory's slab. Subdirectories stand on it, so depth shows as height. */
const SLAB = 0.5;

/** The store fields the layout reads. FsStore has them; tests can pass plain objects. */
export interface LayoutInput {
  readonly count: number;
  readonly ids: Uint32Array;
  readonly parents: Uint32Array;
  readonly kinds: Uint8Array;
  readonly sizes: Float64Array;
  readonly names: readonly string[];
}

/** One box per store row: the corner (x, base, z) with the smallest coordinates, and its size. */
export interface CityLayout {
  readonly count: number;
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly width: Float32Array;
  readonly depth: Float32Array;
  readonly base: Float32Array;
  readonly height: Float32Array;
  /** The highest point of a row and everything inside it. */
  readonly top: Float32Array;
  /** Files and directories inside a directory, at any depth. 0 for a file. */
  readonly entries: Uint32Array;
  /** Children of row r: childRows[childStart[r] .. childStart[r + 1]]. Row `count` is the ground. */
  readonly childStart: Uint32Array;
  readonly childRows: Uint32Array;
  /** Side length of the whole square city, centered on the origin. */
  readonly side: number;
}

/** Height grows with log(size), so a 1 GiB file is taller than a 1 KiB one without dwarfing it. */
export function buildingHeight(size: number): number {
  return 1 + 2 * Math.log2(1 + Math.max(0, size) / 1024);
}

function roundUpToPowerOfTwo(n: number): number {
  return 2 ** Math.ceil(Math.log2(Math.max(1, n)));
}

/** Groups rows by parent (a counting sort), each group with files first, then by name. */
function groupChildren(store: LayoutInput): { start: Uint32Array; rows: Uint32Array } {
  const { count, kinds, names } = store;
  const rowById = new Map<number, number>();
  for (let row = 0; row < count; row++) {
    rowById.set(store.ids[row] ?? 0, row);
  }
  const parentRow = new Uint32Array(count);
  const start = new Uint32Array(count + 2);
  for (let row = 0; row < count; row++) {
    // A root has parent 0, which is no row: it stands on the ground, row `count`.
    const parent = rowById.get(store.parents[row] ?? 0) ?? count;
    parentRow[row] = parent;
    start[parent + 1] = (start[parent + 1] ?? 0) + 1;
  }
  for (let i = 1; i < start.length; i++) {
    start[i] = (start[i] ?? 0) + (start[i - 1] ?? 0);
  }
  const next = start.slice();
  const rows = new Uint32Array(count);
  for (let row = 0; row < count; row++) {
    const at = next[parentRow[row] ?? 0] ?? 0;
    rows[at] = row;
    next[parentRow[row] ?? 0] = at + 1;
  }
  const order = (a: number, b: number): number => {
    const aIsDir = kinds[a] === EntityKind.Dir ? 1 : 0;
    const bIsDir = kinds[b] === EntityKind.Dir ? 1 : 0;
    if (aIsDir !== bIsDir) {
      return aIsDir - bIsDir;
    }
    // Code-unit order, not localeCompare: the layout must not depend on the browser's locale.
    const left = names[a] ?? '';
    const right = names[b] ?? '';
    return left < right ? -1 : left > right ? 1 : 0;
  };
  for (let parent = 0; parent <= count; parent++) {
    const from = start[parent] ?? 0;
    const to = start[parent + 1] ?? 0;
    if (to - from > 1) {
      rows.subarray(from, to).sort(order);
    }
  }
  return { start, rows };
}

interface Rect {
  x: number;
  z: number;
  width: number;
  depth: number;
}

/**
 * Splits `rect` among weighted items and keeps their order: cut the list where both halves weigh
 * about the same, cut the rectangle across its longer side, repeat.
 *
 * Why not the better-known squarified treemap: it sorts by size, so one growing file could move
 * every neighbor.
 */
function split(
  weights: readonly number[],
  from: number,
  to: number,
  rect: Rect,
  place: (item: number, rect: Rect) => void,
): void {
  if (to - from === 1) {
    place(from, rect);
    return;
  }
  let total = 0;
  for (let i = from; i < to; i++) {
    total += weights[i] ?? 0;
  }
  let cut = from + 1;
  let left = weights[from] ?? 0;
  while (cut < to - 1) {
    const withNext = left + (weights[cut] ?? 0);
    if (Math.abs(total - 2 * withNext) >= Math.abs(total - 2 * left)) {
      break;
    }
    left = withNext;
    cut += 1;
  }
  const share = left / total;
  const { x, z, width, depth } = rect;
  if (width >= depth) {
    split(weights, from, cut, { x, z, width: width * share, depth }, place);
    split(weights, cut, to, { x: x + width * share, z, width: width * (1 - share), depth }, place);
  } else {
    split(weights, from, cut, { x, z, width, depth: depth * share }, place);
    split(weights, cut, to, { x, z: z + depth * share, width, depth: depth * (1 - share) }, place);
  }
}

export function layoutCity(store: LayoutInput): CityLayout {
  const { count, kinds, sizes } = store;
  const { start, rows } = groupChildren(store);
  const column = () => new Float32Array(count);
  const layout = {
    count,
    x: column(),
    z: column(),
    width: column(),
    depth: column(),
    base: column(),
    height: column(),
    top: column(),
    entries: new Uint32Array(count + 1),
    childStart: start,
    childRows: rows,
    side: 0,
  };

  // Directories reachable from the ground, parents first. If a broken stream made directories
  // contain each other, they are never reached and keep a size of zero.
  const directories = [count];
  for (const dir of directories) {
    // push() while iterating is fine: for-of visits what is appended.
    for (let i = start[dir] ?? 0; i < (start[dir + 1] ?? 0); i++) {
      const child = rows[i] ?? 0;
      if (kinds[child] === EntityKind.Dir) {
        directories.push(child);
      }
    }
  }
  for (let at = directories.length - 1; at >= 0; at--) {
    const dir = directories[at] ?? 0;
    let entries = 0;
    for (let i = start[dir] ?? 0; i < (start[dir + 1] ?? 0); i++) {
      entries += 1 + (layout.entries[rows[i] ?? 0] ?? 0);
    }
    layout.entries[dir] = entries;
  }

  layout.side = CELL * Math.sqrt(roundUpToPowerOfTwo(layout.entries[count] ?? 0));
  for (const dir of directories) {
    let inner: Rect;
    let floor = 0;
    if (dir === count) {
      const { side } = layout;
      inner = { x: -side / 2, z: -side / 2, width: side, depth: side };
    } else {
      const width = layout.width[dir] ?? 0;
      const depth = layout.depth[dir] ?? 0;
      const border = Math.min(4, 0.05 * Math.min(width, depth));
      inner = {
        x: (layout.x[dir] ?? 0) + border,
        z: (layout.z[dir] ?? 0) + border,
        width: width - 2 * border,
        depth: depth - 2 * border,
      };
      floor = (layout.base[dir] ?? 0) + SLAB;
    }

    const from = start[dir] ?? 0;
    const to = start[dir + 1] ?? 0;
    let firstDir = from;
    while (firstDir < to && kinds[rows[firstDir] ?? 0] !== EntityKind.Dir) {
      firstDir += 1;
    }
    const fileCount = firstDir - from;
    // Item 0 is the block of files, if there are any; then one item per subdirectory.
    const weights = fileCount > 0 ? [roundUpToPowerOfTwo(fileCount)] : [];
    for (let i = firstDir; i < to; i++) {
      weights.push(roundUpToPowerOfTwo(layout.entries[rows[i] ?? 0] ?? 0));
    }
    if (weights.length === 0) {
      continue;
    }
    const firstDirItem = fileCount > 0 ? 1 : 0;
    split(weights, 0, weights.length, inner, (item, rect) => {
      if (item >= firstDirItem) {
        const row = rows[firstDir + item - firstDirItem] ?? 0;
        layout.x[row] = rect.x;
        layout.z[row] = rect.z;
        layout.width[row] = rect.width;
        layout.depth[row] = rect.depth;
        layout.base[row] = floor;
        layout.height[row] = SLAB;
        return;
      }
      // The grid has room for the rounded-up count, so it changes only when that doubles.
      const capacity = weights[0] ?? 1;
      const columns = Math.max(1, Math.ceil(Math.sqrt((capacity * rect.width) / rect.depth)));
      const cellWidth = rect.width / columns;
      const cellDepth = rect.depth / Math.ceil(capacity / columns);
      for (let n = 0; n < fileCount; n++) {
        const row = rows[from + n] ?? 0;
        layout.width[row] = cellWidth * FOOTPRINT;
        layout.depth[row] = cellDepth * FOOTPRINT;
        layout.x[row] = rect.x + ((n % columns) + (1 - FOOTPRINT) / 2) * cellWidth;
        layout.z[row] = rect.z + (Math.floor(n / columns) + (1 - FOOTPRINT) / 2) * cellDepth;
        layout.base[row] = floor;
        layout.height[row] = buildingHeight(sizes[row] ?? 0);
      }
    });
  }

  for (let at = directories.length - 1; at > 0; at--) {
    const dir = directories[at] ?? 0;
    let top = (layout.base[dir] ?? 0) + SLAB;
    for (let i = start[dir] ?? 0; i < (start[dir + 1] ?? 0); i++) {
      const child = rows[i] ?? 0;
      if (kinds[child] !== EntityKind.Dir) {
        layout.top[child] = (layout.base[child] ?? 0) + (layout.height[child] ?? 0);
      }
      top = Math.max(top, layout.top[child] ?? 0);
    }
    layout.top[dir] = top;
  }
  return layout;
}

export interface Ray {
  readonly origin: { readonly x: number; readonly y: number; readonly z: number };
  readonly direction: { readonly x: number; readonly y: number; readonly z: number };
}

/** Distance along the ray to the box of `row` up to height `top`, or Infinity if it misses. */
function hitBox(layout: CityLayout, row: number, top: number, { origin, direction }: Ray): number {
  const x = layout.x[row] ?? 0;
  const z = layout.z[row] ?? 0;
  const base = layout.base[row] ?? 0;
  const x1 = (x - origin.x) / direction.x;
  const x2 = (x + (layout.width[row] ?? 0) - origin.x) / direction.x;
  const y1 = (base - origin.y) / direction.y;
  const y2 = (top - origin.y) / direction.y;
  const z1 = (z - origin.z) / direction.z;
  const z2 = (z + (layout.depth[row] ?? 0) - origin.z) / direction.z;
  const near = Math.max(Math.min(x1, x2), Math.min(y1, y2), Math.min(z1, z2));
  const far = Math.min(Math.max(x1, x2), Math.max(y1, y2), Math.max(z1, z2));
  return near <= far && far >= 0 ? Math.max(near, 0) : Infinity;
}

/**
 * The row of the first building or slab the ray hits, or null.
 *
 * The treemap doubles as a bounding volume hierarchy: if the ray misses a directory's box, it
 * misses everything inside. That takes microseconds where testing every building takes 30 ms.
 */
export function pickRow(layout: CityLayout, ray: Ray): number | null {
  const { childStart, childRows, count } = layout;
  let best = Infinity;
  let found: number | null = null;
  const open = [count];
  for (let dir = open.pop(); dir !== undefined; dir = open.pop()) {
    for (let i = childStart[dir] ?? 0; i < (childStart[dir + 1] ?? 0); i++) {
      const row = childRows[i] ?? 0;
      if (hitBox(layout, row, layout.top[row] ?? 0, ray) >= best) {
        continue;
      }
      const own = hitBox(layout, row, (layout.base[row] ?? 0) + (layout.height[row] ?? 0), ray);
      if (own < best) {
        best = own;
        found = row;
      }
      if ((childStart[row + 1] ?? 0) > (childStart[row] ?? 0)) {
        open.push(row);
      }
    }
  }
  return found;
}
