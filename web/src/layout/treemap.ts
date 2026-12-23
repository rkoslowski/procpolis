import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { GROUND, type FsStore } from '../store/fs-store';
import { isOfSystem, NORTH_EDGE, SOUTH_EDGE } from './center';
import { METER } from './landmark';

// The city plan (ADR 0008): an ordered treemap. A directory is a rectangle that contains the
// rectangles of its subdirectories and a grid with its files. Children keep their name order and
// weights are rounded up in steps, so a single new file rarely rearranges the city. Two of them
// make the whole city: the folders of the system behind the center, all others in front (ADR 0035).
// Pure TypeScript, no DOM and no Three.js, so it can move into a Web Worker.

/** Ground per file, in world units, before borders. */
const CELL = 10;
/** Share of its grid cell a building covers. */
const FOOTPRINT = 0.7;
/** How much longer than wide it can be. A file alone in a folder can have a very long cell. */
const WIDEST = 1.5;
/** Thickness of a directory's slab. Subdirectories stand on it, so depth shows as height. */
const SLAB = 0.5;

/** How wide the streets between large blocks are: two lanes. The paving at the edge of each folder is their sidewalk. */
export const STREET = 5;
/** A block has to be this wide and deep for a street next to it. */
const BLOCK = 60;

/** No parent: a row that isn't in the city, and the ground itself. */
const NONE = -1;
const NO_ROWS: readonly number[] = [];

/** Height grows with log(size), so a 1 GiB file is taller than a 1 KiB one without dwarfing it. */
export function buildingHeight(size: number): number {
  return 1 + 2 * Math.log2(1 + Math.max(0, size) / 1024);
}

/**
 * How many things there is room for: in steps of an eighth to a quarter, so that one more rarely moves the others,
 * and at most a fifth stays free. Steps of two would move them less, but leave up to half of the ground empty.
 */
export function roomFor(count: number): number {
  const step = Math.max(count > 4 ? 2 : 1, 2 ** (Math.floor(Math.log2(Math.max(1, count))) - 2));
  return Math.ceil(Math.max(1, count) / step) * step;
}

export interface Rect {
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
}

/** A street between two blocks of a folder. It lies on the ground of the folder and runs along its longer side. */
export interface Street extends Rect {
  readonly base: number;
}

/**
 * The free cells of a folder: its grid has room for more files, so that a new one doesn't move the others.
 * Cells count from the left, then from the back to the front.
 */
export interface Vacant {
  readonly x: number;
  readonly z: number;
  readonly base: number;
  readonly cellWidth: number;
  readonly cellDepth: number;
  readonly columns: number;
  /** The first free cell, and the one after the last. */
  readonly from: number;
  readonly to: number;
}

/** Whether two flat objects have the same numbers in them. */
const isSame = (a: object, b: object = {}): boolean => {
  const [left, right] = [Object.values(a), Object.values(b)];
  return left.length === right.length && left.every((value, i) => value === right[i]);
};

const NOWHERE: Rect = { x: 0, z: 0, width: 0, depth: 0 };

/** A box, given by its corner with the smallest coordinates and its size. */
export interface Box extends Rect {
  readonly base: number;
  readonly height: number;
}

/**
 * Splits `rect` among weighted items and keeps their order: cut the list where both halves weigh
 * about the same, cut the rectangle across its longer side, repeat.
 *
 * Why not the better-known squarified treemap: it sorts by size, so one growing file could move
 * every neighbor.
 *
 * With `streets`, a cut between two large halves leaves room for a street, which is added there.
 */
export function split(
  weights: readonly number[],
  from: number,
  to: number,
  rect: Rect,
  place: (item: number, rect: Rect) => void,
  streets?: Rect[],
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
  const [along, across] = [Math.max(width, depth), Math.min(width, depth)];
  const smaller = Math.min(across, along * share, along * (1 - share));
  const gap = streets !== undefined && smaller >= BLOCK ? STREET : 0;
  const first = along * share - gap / 2;
  const second = along * (1 - share) - gap / 2;
  if (width >= depth) {
    if (gap > 0) {
      streets?.push({ x: x + first, z, width: gap, depth });
    }
    split(weights, from, cut, { x, z, width: first, depth }, place, streets);
    split(weights, cut, to, { x: x + first + gap, z, width: second, depth }, place, streets);
  } else {
    if (gap > 0) {
      streets?.push({ x, z: z + first, width, depth: gap });
    }
    split(weights, from, cut, { x, z, width, depth: first }, place, streets);
    split(weights, cut, to, { x, z: z + first + gap, width, depth: second }, place, streets);
  }
}

/**
 * One box per store row: the corner (x, base, z) with the smallest coordinates, and its size. A
 * row that isn't in the city has a box of size zero.
 *
 * update() lays out again only what a change can affect. The first layout is an update in which
 * every row is new, so there is one algorithm, and the result never depends on how the city got
 * to its current state.
 */
export class CityLayout {
  x = new Float32Array(0);
  z = new Float32Array(0);
  width = new Float32Array(0);
  depth = new Float32Array(0);
  base = new Float32Array(0);
  height = new Float32Array(0);
  /** The highest point of a row and everything inside it. */
  top = new Float32Array(0);
  /** Files and directories inside a directory, at any depth. 0 for a file. */
  entries = new Uint32Array(0);
  /** Free ground, by folder. */
  readonly vacant = new Map<number, Vacant>();
  /** The streets between the parts of a folder, by folder. */
  readonly streets = new Map<number, readonly Street[]>();
  /** Counts how often free ground or streets have changed, so that whoever draws them knows when to do it again. */
  groundChanges = 0;
  /** How wide the city is. Without the strip of the center, it is about as deep. */
  side = 0;
  /** How far the files reach behind the center and in front of it. */
  halves: { readonly system: Rect; readonly own: Rect } = { system: NOWHERE, own: NOWHERE };

  // What the last update saw, to find out what is different now.
  private parentRows = new Int32Array(0);
  private isDir = new Uint8Array(0);
  private readonly names: string[] = [];

  /** Children per directory: files first, then by name. */
  private readonly childLists = new Map<number, number[]>();
  /** Directories whose children need new places. */
  private readonly stale = new Set<number>();
  private changed: number[] = [];

  /** The rows directly inside a directory. GROUND has the roots. */
  children(dir: number): readonly number[] {
    return this.childLists.get(dir) ?? NO_ROWS;
  }

  /**
   * Brings the plan up to date after the rows in `touched` were added, changed or freed. Returns
   * the rows whose boxes are different now; a row can appear more than once.
   */
  update(store: FsStore, touched: readonly number[]): readonly number[] {
    this.reserve(store.ids.length);
    this.changed = [];
    this.regroup(store, touched);
    if (this.stale.size === 0) {
      return this.changed;
    }

    // Counts can change all the way up. Parents come first in `order`. If a broken stream made
    // directories contain each other, they are not reached from the ground and left alone.
    const affected = this.withParents(this.stale);
    const order = [GROUND];
    for (const dir of order) {
      // push() while iterating is fine: for-of visits what is appended.
      for (const child of this.children(dir)) {
        if (this.isDir[child] === 1 && affected.has(child)) {
          order.push(child);
        }
      }
    }
    for (const dir of order.reverse()) {
      this.count(dir);
    }

    const moved = new Set<number>();
    const visited = [GROUND];
    for (const dir of visited) {
      if (this.stale.delete(dir) || moved.has(dir)) {
        this.placeChildren(store, dir, moved);
      }
      for (const child of this.children(dir)) {
        if (this.isDir[child] === 1 && (affected.has(child) || moved.has(child))) {
          visited.push(child);
        }
      }
    }
    for (const dir of visited.reverse()) {
      let top = (this.base[dir] ?? 0) + SLAB;
      for (const child of this.children(dir)) {
        top = Math.max(top, this.top[child] ?? 0);
      }
      this.top[dir] = top;
    }
    return this.changed;
  }

  /** Moves the touched rows to the child lists they belong in now. */
  private regroup(store: FsStore, touched: readonly number[]): void {
    const leaving = new Set<number>();
    const joining = new Map<number, number[]>();
    const regrouped = new Set<number>();
    for (const row of touched) {
      const kind = store.kinds[row];
      const alive = kind !== EntityKind.Unknown;
      const isDir = kind === EntityKind.Dir ? 1 : 0;
      const name = store.names[row] ?? '';
      const parent = alive ? (store.indexOf(store.parents[row] ?? 0) ?? GROUND) : NONE;
      const oldParent = this.parentRows[row] ?? NONE;
      if (parent === oldParent && name === this.names[row] && isDir === this.isDir[row]) {
        if (parent !== NONE && isDir === 0) {
          this.stale.add(parent); // its size may be different; a directory's own size isn't shown
        }
        continue;
      }
      if (oldParent !== NONE) {
        leaving.add(row);
        regrouped.add(oldParent);
      }
      if (parent !== NONE) {
        regrouped.add(parent);
        const list = joining.get(parent);
        if (list === undefined) {
          joining.set(parent, [row]);
        } else {
          list.push(row);
        }
      } else {
        this.place(row, 0, 0, 0, 0, 0, 0);
      }
      this.parentRows[row] = parent;
      this.names[row] = name;
      this.isDir[row] = isDir;
      this.entries[row] = isDir === 1 ? (this.entries[row] ?? 0) : 0;
    }

    for (const dir of regrouped) {
      if (dir !== GROUND && this.isDir[dir] !== 1) {
        this.childLists.delete(dir);
        this.free(dir, null);
        this.pave(dir, []);
        this.stale.delete(dir);
        continue;
      }
      const list = (this.childLists.get(dir) ?? []).filter((row) => !leaving.has(row));
      const added = joining.get(dir);
      if (added !== undefined) {
        // concat, not push(...added): a spread of 100,000 arguments overflows the stack.
        this.childLists.set(dir, list.concat(added).sort(this.byKindAndName));
      } else {
        this.childLists.set(dir, list); // still in order
      }
      this.stale.add(dir);
    }
  }

  private readonly byKindAndName = (a: number, b: number): number => {
    const kinds = (this.isDir[a] ?? 0) - (this.isDir[b] ?? 0);
    if (kinds !== 0) {
      return kinds;
    }
    // Code-unit order, not localeCompare: the layout must not depend on the browser's locale.
    const left = this.names[a] ?? '';
    const right = this.names[b] ?? '';
    // Different bytes can decode to the same text, so the row decides in the end.
    return left < right ? -1 : left > right ? 1 : a - b;
  };

  private withParents(dirs: ReadonlySet<number>): Set<number> {
    const result = new Set<number>();
    for (const start of dirs) {
      for (let dir = start; dir !== NONE && !result.has(dir); dir = this.parentRows[dir] ?? NONE) {
        result.add(dir);
      }
    }
    return result;
  }

  /** Counts what is inside `dir`. If that changes its weight, its parent must be divided anew. */
  private count(dir: number): void {
    let entries = 0;
    for (const child of this.children(dir)) {
      entries += 1 + (this.entries[child] ?? 0);
    }
    const sameWeight = roomFor(entries) === roomFor(this.entries[dir] ?? 0);
    this.entries[dir] = entries;
    if (dir !== GROUND) {
      if (!sameWeight) {
        this.stale.add(this.parentRows[dir] ?? GROUND);
      }
      return;
    }
    // Only the depth grows in small steps. If the width did too, everything would move every time.
    this.side = CELL * Math.sqrt(2 ** Math.ceil(Math.log2(Math.max(1, entries))));
    // Both halves touch the center and grow away from it, so one that grows doesn't move the other.
    const depthOf = (isSystem: boolean): number => {
      const rows = this.roots(isSystem);
      const inside = rows.reduce((sum, row) => sum + 1 + (this.entries[row] ?? 0), 0);
      return rows.length === 0 ? 0 : (CELL * CELL * roomFor(inside)) / this.side;
    };
    const wide = { x: -this.side / 2, width: this.side };
    const [behind, before] = [depthOf(true), depthOf(false)];
    const system = { ...wide, z: NORTH_EDGE * METER - behind, depth: behind };
    const own = { ...wide, z: SOUTH_EDGE * METER, depth: before };
    const { halves } = this;
    if (
      halves.system.width !== wide.width ||
      halves.system.depth !== behind ||
      halves.own.depth !== before
    ) {
      this.halves = { system, own };
      this.stale.add(GROUND);
    }
  }

  /** The roots that belong to the system, or the others. */
  private roots(ofSystem: boolean): number[] {
    return this.children(GROUND).filter((row) => isOfSystem(this.names[row] ?? '') === ofSystem);
  }

  /** Divides the ground of `dir` among its children. Adds directories that moved to `moved`. */
  private placeChildren(store: FsStore, dir: number, moved: Set<number>): void {
    if (dir === GROUND) {
      const { system, own } = this.halves;
      this.pave(dir, [
        ...this.divide(store, dir, this.roots(true), system, 0, moved),
        ...this.divide(store, dir, this.roots(false), own, 0, moved),
      ]);
      return;
    }
    const width = this.width[dir] ?? 0;
    const depth = this.depth[dir] ?? 0;
    const border = Math.min(4, 0.05 * Math.min(width, depth));
    const inner = {
      x: (this.x[dir] ?? 0) + border,
      z: (this.z[dir] ?? 0) + border,
      width: width - 2 * border,
      depth: depth - 2 * border,
    };
    const floor = (this.base[dir] ?? 0) + SLAB;
    const streets = this.divide(store, dir, this.children(dir), inner, floor, moved);
    // Those that reach the paving at the edge of the folder cross it.
    const reach = (from: number, size: number, start: number, all: number): [number, number] => {
      const before = Math.abs(from - start) < 0.01 ? border : 0;
      const after = Math.abs(from + size - start - all) < 0.01 ? border : 0;
      return [from - before, size + before + after];
    };
    this.pave(
      dir,
      streets.map((street) => {
        if (street.width > street.depth) {
          const [x, width] = reach(street.x, street.width, inner.x, inner.width);
          return { ...street, x, width };
        }
        const [z, depth] = reach(street.z, street.depth, inner.z, inner.depth);
        return { ...street, z, depth };
      }),
    );
  }

  private pave(dir: number, streets: readonly Street[]): void {
    const old = this.streets.get(dir) ?? [];
    if (streets.length !== old.length || streets.some((street, i) => !isSame(street, old[i]))) {
      this.groundChanges += 1;
    }
    if (streets.length > 0) {
      this.streets.set(dir, streets);
    } else {
      this.streets.delete(dir);
    }
  }

  private free(dir: number, vacant: Vacant | null): void {
    if (!isSame(vacant ?? {}, this.vacant.get(dir) ?? {})) {
      this.groundChanges += 1;
    }
    if (vacant === null) {
      this.vacant.delete(dir);
    } else {
      this.vacant.set(dir, vacant);
    }
  }

  /** Divides `inner` among `rows`, and returns the streets between them. */
  private divide(
    store: FsStore,
    dir: number,
    rows: readonly number[],
    inner: Rect,
    floor: number,
    moved: Set<number>,
  ): Street[] {
    let fileCount = 0;
    while (fileCount < rows.length && this.isDir[rows[fileCount] ?? 0] !== 1) {
      fileCount += 1;
    }
    // Item 0 is the block of files, if there are any; then one item per subdirectory.
    const weights = fileCount > 0 ? [roomFor(fileCount)] : [];
    for (let i = fileCount; i < rows.length; i++) {
      weights.push(roomFor(this.entries[rows[i] ?? 0] ?? 0));
    }
    if (fileCount === 0) {
      this.free(dir, null);
    }
    if (weights.length === 0) {
      return [];
    }
    const streets: Rect[] = [];
    const firstDirItem = fileCount > 0 ? 1 : 0;
    const place = (item: number, rect: Rect): void => {
      if (item >= firstDirItem) {
        const row = rows[fileCount + item - firstDirItem] ?? 0;
        if (this.place(row, rect.x, rect.z, rect.width, rect.depth, floor, SLAB)) {
          moved.add(row);
        }
        return;
      }
      // The grid has room for the rounded-up count, so it changes only when that does.
      const capacity = weights[0] ?? 1;
      const square = Math.sqrt((capacity * rect.width) / rect.depth);
      // Rounded up or down, whichever leaves fewer cells empty in the last row.
      const [up, down] = [Math.ceil(square), Math.max(1, Math.floor(square))];
      const columns =
        up * Math.ceil(capacity / up) <= down * Math.ceil(capacity / down) ? up : down;
      const cellWidth = rect.width / columns;
      const cellDepth = rect.depth / Math.ceil(capacity / columns);
      this.free(dir, {
        x: rect.x,
        z: rect.z,
        base: floor,
        cellWidth,
        cellDepth,
        columns,
        from: fileCount,
        to: columns * Math.ceil(capacity / columns),
      });
      const width = Math.min(cellWidth, cellDepth * WIDEST) * FOOTPRINT;
      const depth = Math.min(cellDepth, cellWidth * WIDEST) * FOOTPRINT;
      for (let n = 0; n < fileCount; n++) {
        const row = rows[n] ?? 0;
        this.place(
          row,
          rect.x + ((n % columns) + 0.5) * cellWidth - width / 2,
          rect.z + (Math.floor(n / columns) + 0.5) * cellDepth - depth / 2,
          width,
          depth,
          floor,
          buildingHeight(store.sizes[row] ?? 0),
        );
        this.top[row] = (this.base[row] ?? 0) + (this.height[row] ?? 0);
      }
    };
    split(weights, 0, weights.length, inner, place, streets);
    return streets.map((street) => ({ ...street, base: floor }));
  }

  /** Sets a row's box. Returns false if that is where it was already. */
  private place(
    row: number,
    x: number,
    z: number,
    width: number,
    depth: number,
    base: number,
    height: number,
  ): boolean {
    // The columns are float32, so the new values are rounded the same way before comparing.
    if (
      this.x[row] === Math.fround(x) &&
      this.z[row] === Math.fround(z) &&
      this.width[row] === Math.fround(width) &&
      this.depth[row] === Math.fround(depth) &&
      this.base[row] === Math.fround(base) &&
      this.height[row] === Math.fround(height)
    ) {
      return false;
    }
    this.x[row] = x;
    this.z[row] = z;
    this.width[row] = width;
    this.depth[row] = depth;
    this.base[row] = base;
    this.height[row] = height;
    this.changed.push(row);
    return true;
  }

  private reserve(capacity: number): void {
    const old = this.x.length;
    if (capacity <= old) {
      return;
    }
    const grow = (column: Float32Array): Float32Array<ArrayBuffer> => {
      const larger = new Float32Array(capacity);
      larger.set(column);
      return larger;
    };
    this.x = grow(this.x);
    this.z = grow(this.z);
    this.width = grow(this.width);
    this.depth = grow(this.depth);
    this.base = grow(this.base);
    this.height = grow(this.height);
    this.top = grow(this.top);
    const entries = new Uint32Array(capacity);
    entries.set(this.entries);
    this.entries = entries;
    const isDir = new Uint8Array(capacity);
    isDir.set(this.isDir);
    this.isDir = isDir;
    const parentRows = new Int32Array(capacity).fill(NONE, old);
    parentRows.set(this.parentRows);
    this.parentRows = parentRows;
  }
}

export interface Ray {
  readonly origin: { readonly x: number; readonly y: number; readonly z: number };
  readonly direction: { readonly x: number; readonly y: number; readonly z: number };
}

/** The part of CityLayout that picking needs. */
export type Boxes = Pick<
  CityLayout,
  'x' | 'z' | 'width' | 'depth' | 'base' | 'height' | 'top' | 'children'
>;

/** Distance along the ray to a box, or Infinity if it misses. */
export function hitBox(
  { x, z, width, depth, base, height }: Box,
  { origin, direction }: Ray,
): number {
  const x1 = (x - origin.x) / direction.x;
  const x2 = (x + width - origin.x) / direction.x;
  const y1 = (base - origin.y) / direction.y;
  const y2 = (base + height - origin.y) / direction.y;
  const z1 = (z - origin.z) / direction.z;
  const z2 = (z + depth - origin.z) / direction.z;
  const near = Math.max(Math.min(x1, x2), Math.min(y1, y2), Math.min(z1, z2));
  const far = Math.min(Math.max(x1, x2), Math.max(y1, y2), Math.max(z1, z2));
  return near <= far && far >= 0 ? Math.max(near, 0) : Infinity;
}

/** What a ray hits, and how far away it is. */
export interface Hit {
  readonly row: number;
  readonly distance: number;
}

/** The box of a row, up to its own height or, with `top`, up to the top of everything inside it. */
export function boxOf(boxes: Boxes, row: number, top?: number): Box {
  const base = boxes.base[row] ?? 0;
  return {
    x: boxes.x[row] ?? 0,
    z: boxes.z[row] ?? 0,
    width: boxes.width[row] ?? 0,
    depth: boxes.depth[row] ?? 0,
    base,
    height: top === undefined ? (boxes.height[row] ?? 0) : top - base,
  };
}

/**
 * The first building or slab the ray hits, or null.
 *
 * The treemap doubles as a bounding volume hierarchy: if the ray misses a directory's box, it
 * misses everything inside. That takes microseconds where testing every building takes 30 ms.
 */
export function pickRow(boxes: Boxes, ray: Ray): Hit | null {
  let best = Infinity;
  let found: number | null = null;
  const open = [GROUND];
  for (let dir = open.pop(); dir !== undefined; dir = open.pop()) {
    for (const row of boxes.children(dir)) {
      if (hitBox(boxOf(boxes, row, boxes.top[row] ?? 0), ray) >= best) {
        continue;
      }
      const own = hitBox(boxOf(boxes, row), ray);
      if (own < best) {
        best = own;
        found = row;
      }
      if (boxes.children(row).length > 0) {
        open.push(row);
      }
    }
  }
  return found === null ? null : { row: found, distance: best };
}
