import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { GROUND, type FsStore } from '../store/fs-store';
import { Building, buildingOf } from './buildings';
import { isOfSystem } from './center';
import {
  BLOCK,
  blockOf,
  floorsOf,
  footprintOf,
  joinedOf,
  mergeBlock,
  NEIGHBORS,
  sectionHeight,
} from './houses';
import { METER } from './landmark';
import { NOWHERE } from './path';
import { CELL, FLOOR, Half, Use } from './plots';
import { Soil, spreadFor, Terrain } from './terrain';
import { buildingHeight, hitBox, roomFor, type Box, type Ray } from './treemap';
import { finish, Pace, type Work } from './work';

// The city plan (ADR 0036): districts made of equal plots. One winding path visits the plots of each half of the
// city, and a folder gets the next piece of it, first for its files, then for its folders. So it is connected and
// lies inside its parent. Where large folders touch, the plots between them become streets.
// Both banks of the river get about the same. The few folders on the cut have ground on both of them (ADR 0043).
// Pure TypeScript, no DOM and no Three.js.

/** The side of a house that stands alone. It is in the middle of its plot. */
const HOUSE = 7;
/** Folders that need this many plots are districts of their own, with streets around them. */
const LARGE = 60;
/** The share of a large folder that is free at least. */
const SPARE = 1 / 8;
/** The free ground lies in small parks of about this many plots, all over the folder. */
const PARK = { least: 12, more: 40 } as const;
/** How often a folder is laid out again because a piece of it would lie apart. */
const ROUNDS = 6;
/** For each plot that is needed, so many are there at first: streets and parks take the rest. */
const ROOM = 1.35;
/** Below that many, it would hardly fit. */
const TIGHT = 1.25;
/** This share of the land may be left over as a park at the end of the path. With more, the city gets a smaller outline. */
const LEFT_OVER = 0.05;
/** How often the outline is changed at most. */
const FITTINGS = 4;
/** A small one is done so quickly that it can be fitted better. */
const SMALL = 20_000;
/** One bank may have this much more of the plots than the middle. An even city isn't worth more folders on both banks. */
const UNEVEN = 0.04;
/** Folders that need fewer plots stay on one bank. */
const DIVISIBLE = 240;
/** What is built on land that isn't free. */
const FIXED: Readonly<Record<number, Use>> = {
  [Soil.Road]: Use.Street,
  [Soil.Site]: Use.Site,
  [Soil.Green]: Use.Green,
};
/** With more changes than this, and more than a share of all files, everything is laid out again. */
const MANY = 1000;
const MANY_SHARE = 1 / 8;
/** Laying out more of the path than this takes too long for one frame, no matter in how many pieces. */
const LONG = 60_000;

const NONE = -1;
const NO_ROWS: readonly number[] = [];

const BESIDE = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
] as const;
/** All eight, in a circle. */
const AROUND = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
] as const;

/** What the plan has to know about files and folders to put them in their places. */
type Tree = Pick<FsStore, 'kinds' | 'parents' | 'names' | 'indexOf'>;

/** One number for a plot of either half, or for what a folder has there. */
const plotOf = (half: Half, step: number): number => 2 * step + (half.isNorth ? 1 : 0);

/** What a folder has on one bank, if it has ground on both: its piece of the path, the box around it, and its top. */
interface Part {
  from: number;
  to: number;
  box: readonly [x0: number, x1: number, z0: number, z1: number];
  top: number;
}

const noPart = (): Part => ({
  from: NOWHERE,
  to: NOWHERE,
  box: [Infinity, -Infinity, Infinity, -Infinity],
  top: 0,
});

/** Somebody who left the city or another folder, with where they were. */
interface Leaver {
  readonly row: number;
  readonly parent: number;
  /** What was in it. */
  readonly inside: readonly number[];
}

/** What is different since the last update. */
interface Changes {
  readonly files: Leaver[];
  readonly folders: Leaver[];
  readonly resized: number[];
  /** Folders whose list of children is another one now. */
  readonly regrouped: Set<number>;
}

/**
 * One box per store row: the corner (x, base, z) with the smallest coordinates, and its size. That of a folder is
 * the box around its ground. A row that isn't in the city has a box of size zero.
 *
 * The first update lays out everything, and the result doesn't depend on the order in which files arrived. After
 * that, whoever has a place keeps it if possible: new files take free plots of their folder, and only a folder
 * that is full is laid out again, with the smallest large folder around it.
 */
export class CityLayout {
  x = new Float32Array(0);
  z = new Float32Array(0);
  width = new Float32Array(0);
  depth = new Float32Array(0);
  base = new Float32Array(0);
  height = new Float32Array(0);
  /** At least the highest point of a row and everything inside it. */
  top = new Float32Array(0);
  /** Files and directories inside a directory, at any depth. 0 for a file. */
  entries = new Uint32Array(0);
  /** How deep a folder lies. The roots are at 1. */
  level = new Uint16Array(0);
  /** The piece of the path that belongs to a folder. A file has only a start. NOWHERE without a place. */
  start = new Int32Array(0);
  private end = new Int32Array(0);
  /** Which building each row has: a value of `Building`. */
  buildings = new Uint8Array(0);
  /** How many floors a file has if it becomes part of a house, or 0. */
  floors = new Uint8Array(0);
  /** Which part of a house a file is (houses.ts), or 0 if it stands alone. */
  sections = new Uint16Array(0);
  /** The plot for which `sections` was found: twice its step, plus 1 in the north. */
  private plots = new Int32Array(0);

  /** Where the river is, how far the city reaches, and where the landmarks stand. */
  terrain = new Terrain(0, 0, 0);
  readonly north = new Half(true);
  readonly south = new Half(false);
  /** Counts how often plots have changed, so that whoever draws them knows when to do it again. */
  groundChanges = 0;
  /** How wide the city is. */
  side = 0;

  /** Plots that a folder needs, without streets. */
  private needs = new Uint32Array(0);
  private isLarge = new Uint8Array(0);
  private isNorth = new Uint8Array(0);
  /** The bank of each root, and of the folders that lie on another one than the files of the folder around them. */
  private readonly banks = new Map<number, Half>();
  /** The folders on both banks, with what they have in the south and in the north. Their files are in the north. */
  private readonly divided = new Map<number, readonly [south: Part, north: Part]>();
  // What the last update saw, to find out what is different now.
  private parentRows = new Int32Array(0);
  private isDir = new Uint8Array(0);
  private readonly names: string[] = [];
  /** Children per directory: files first, then by name. */
  private readonly childLists = new Map<number, number[]>();

  // While something is laid out: on which path, the next step, and where to stop.
  private half = this.south;
  private cursor = 0;
  private limit = Infinity;
  private isFull = false;
  /** Free plots so far, and all plots that aren't water or outside of the city. */
  private parks = 0;
  private built = 0;
  /** Plots that would lie apart from the rest of their folder, and who gets them instead, as green. */
  private readonly barred = new Map<number, number>();
  private changed: number[] = [];
  private isLaidOut = false;
  private readonly pace = new Pace();
  /** Whether some files have no place, because making room for them would have taken too long. */
  isCrowded = false;
  /** How many plots may still be laid out again in this update. */
  private hurry = Infinity;

  /** The rows directly inside a directory. GROUND has the roots. */
  children(dir: number): readonly number[] {
    return this.childLists.get(dir) ?? NO_ROWS;
  }

  halfOf(row: number): Half {
    return this.isNorth[row] === 1 ? this.north : this.south;
  }

  /** The banks on which a folder has ground. */
  halvesOf(dir: number): readonly Half[] {
    return this.divided.has(dir) ? [this.north, this.south] : [this.halfOf(dir)];
  }

  private partOf(dir: number, half: Half): Part | undefined {
    return this.divided.get(dir)?.[half.isNorth ? 1 : 0];
  }

  /** The middle of a plot in the middle of a folder. The middle of its box can lie outside of it. */
  heart(dir: number): { readonly x: number; readonly z: number } {
    const half = this.halfOf(dir);
    const [from, to] = [this.start[dir] ?? 0, this.end[dir] ?? 0];
    const middle = Math.floor((from + to) / 2);
    let away = 0;
    // The path can lead through water, or over the ground of others.
    while (away < middle - from && !this.isOn(half, middle - away, dir)) {
      away = away > 0 && this.isOn(half, middle + away, dir) ? -away : Math.abs(away) + 1;
    }
    const step = middle - away;
    const { path } = half;
    return {
      x: half.xOf(path.columnOf(step)) + CELL / 2,
      z: half.zOf(path.lineOf(step)) + CELL / 2,
    };
  }

  /** Whether a plot lies on the ground of a folder. Water never does, even if the path of the folder leads through it. */
  isOn(half: Half, step: number, dir: number): boolean {
    const [from, to] = this.rangeOf(dir, half);
    if (step < from || step >= to || half.use[step] === Use.Nothing) {
      return false;
    }
    // All folders around a plot contain each other, so the deeper one lies inside the other.
    return (this.level[half.folder[step] ?? 0] ?? 0) >= (this.level[dir] ?? 0);
  }

  /** Whether the city has a plot at this point, on either side of the river. */
  readonly isBuilt = (x: number, z: number): boolean =>
    [this.north, this.south].some(
      (half) => half.stepAt(half.columnAt(x), half.lineAt(z)) !== NOWHERE,
    );

  /** The piece of the path on which a folder lies, on one bank. */
  rangeOf(dir: number, half = this.halfOf(dir)): readonly [from: number, to: number] {
    const part = this.partOf(dir, half);
    if (part !== undefined) {
      return [part.from, part.to];
    }
    return this.halfOf(dir) === half
      ? [this.start[dir] ?? NOWHERE, this.end[dir] ?? NOWHERE]
      : [NOWHERE, NOWHERE];
  }

  private setRange(dir: number, half: Half, from: number, to: number): void {
    const part = this.partOf(dir, half);
    if (part !== undefined) {
      part.from = from;
      part.to = to;
    }
    if (part === undefined || half.isNorth) {
      this.start[dir] = from;
      this.end[dir] = to;
      this.isNorth[dir] = half.isNorth ? 1 : 0;
    }
  }

  /** A new city for everything in the store. Files can come and go while it is built: update() finds them later. */
  static *build(store: FsStore): Work<CityLayout> {
    const layout = new CityLayout();
    yield* layout.reserve(store.ids.length);
    yield;
    const { rowCount } = store;
    // Who is in which folder has to fit together, so it is remembered as it was at one moment.
    const tree: Tree = {
      kinds: store.kinds.slice(0, rowCount),
      parents: store.parents.slice(0, rowCount),
      names: store.names.slice(0, rowCount),
      indexOf: (id) => store.indexOf(id),
    };
    yield;
    const rows: number[] = [];
    for (let row = 1; row < rowCount; row++) {
      rows.push(row);
    }
    yield;
    const { regrouped } = yield* layout.regroup(tree, rows);
    for (const row of rows) {
      if (layout.pace.isDue()) yield;
      layout.buildings[row] = buildingOf(store, row);
    }
    yield* layout.recount(regrouped);
    yield* layout.layEverything(store);
    yield* layout.mergeAll(store);
    layout.changed = [];
    return layout;
  }

  /**
   * Brings the plan up to date after the rows in `touched` were added, changed or freed. Returns
   * the rows whose boxes are different now; a row can appear more than once. With `isHurried`, it doesn't
   * lay out large pieces of the city: `isCrowded` tells if that would have been needed. With `isSteady`, nobody
   * ever moves: whoever finds no free plot in their folder has no house.
   */
  update(
    store: FsStore,
    touched: readonly number[],
    isHurried = false,
    isSteady = false,
  ): readonly number[] {
    finish(this.reserve(store.ids.length));
    this.changed = [];
    const changes = finish(this.regroup(store, touched));
    for (const row of touched) {
      this.buildings[row] = buildingOf(store, row);
    }
    this.release(changes);
    const order = finish(this.recount(changes.regrouped));
    const isMuch = !isHurried && this.isMuch(touched.length - changes.resized.length);
    if (!this.isLaidOut || isMuch) {
      finish(this.layEverything(store));
      finish(this.mergeAll(store));
    } else {
      this.settle(store, order, isHurried, isSteady);
      for (const row of changes.resized) {
        this.placeFile(store, row);
      }
      this.merge(store, touched);
    }
    return this.changed;
  }

  /** Whether so much has changed that a new city is better than many small changes. */
  needsNew(store: FsStore, touched: readonly number[]): boolean {
    if (!this.isLaidOut) {
      return true;
    }
    // Most often there are only a few, and then there is nothing to count.
    return (
      this.isMuch(touched.length) &&
      this.isMuch(touched.reduce((sum, row) => sum + (this.isElsewhere(store, row) ? 1 : 0), 0))
    );
  }

  private isMuch(count: number): boolean {
    return count > MANY && count > MANY_SHARE * (this.entries[GROUND] ?? 0);
  }

  /** Whether a row came, left, or belongs somewhere else than at the last update. */
  private isElsewhere(store: Tree, row: number): boolean {
    const isGone = store.kinds[row] === EntityKind.Unknown;
    return (
      store.names[row] !== this.names[row] ||
      (isGone ? NONE : (store.indexOf(store.parents[row] ?? 0) ?? GROUND)) !== this.parentRows[row]
    );
  }

  /** Moves the touched rows to the child lists they belong in now. */
  private *regroup(store: Tree, touched: readonly number[]): Work<Changes> {
    const changes: Changes = {
      files: [],
      folders: [],
      resized: [],
      regrouped: new Set(),
    };
    const { regrouped } = changes;
    const leaving = new Set<number>();
    const joining = new Map<number, number[]>();
    for (const row of touched) {
      if (this.pace.isDue()) yield;
      const kind = store.kinds[row];
      const alive = kind !== EntityKind.Unknown;
      const isDir = kind === EntityKind.Dir ? 1 : 0;
      const name = store.names[row] ?? '';
      const parent = alive ? (store.indexOf(store.parents[row] ?? 0) ?? GROUND) : NONE;
      const oldParent = this.parentRows[row] ?? NONE;
      if (parent === oldParent && name === this.names[row] && isDir === this.isDir[row]) {
        if (parent !== NONE && isDir === 0) {
          changes.resized.push(row);
        }
        continue;
      }
      if (oldParent !== NONE) {
        leaving.add(row);
        regrouped.add(oldParent);
        const list = this.isDir[row] === 1 ? changes.folders : changes.files;
        list.push({ row, parent: oldParent, inside: this.children(row) });
      }
      if (parent !== NONE) {
        regrouped.add(parent);
        if (isDir === 1) {
          regrouped.add(row); // counted even if nothing is in it
        }
        add(joining, parent, row);
      }
      this.parentRows[row] = parent;
      this.names[row] = name;
      this.isDir[row] = isDir;
      this.entries[row] = isDir === 1 ? (this.entries[row] ?? 0) : 0;
    }

    let sorted = 0;
    for (const dir of regrouped) {
      if (sorted > 4096) {
        sorted = 0;
        yield;
      }
      if (dir !== GROUND && this.isDir[dir] !== 1) {
        this.childLists.delete(dir);
        continue;
      }
      const list = (this.childLists.get(dir) ?? []).filter((row) => !leaving.has(row));
      const added = joining.get(dir);
      // concat, not push(...added): a spread of 100,000 arguments overflows the stack.
      this.childLists.set(
        dir,
        added === undefined ? list : list.concat(added).sort(this.byKindAndName),
      );
      sorted += 1 + (added?.length ?? 0);
    }
    return changes;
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

  /**
   * Counts again what is inside the folders in `dirs` and around them. Returns those that can be reached from the
   * ground, parents first. If a broken stream made folders contain each other, they are left alone.
   */
  private *recount(dirs: ReadonlySet<number>): Work<number[]> {
    const affected = new Set<number>();
    for (const start of dirs) {
      if (this.pace.isDue()) yield;
      for (
        let dir = start;
        dir !== NONE && !affected.has(dir);
        dir = this.parentRows[dir] ?? NONE
      ) {
        affected.add(dir);
      }
    }
    const order = [GROUND];
    for (const dir of order) {
      if (this.pace.isDue()) yield;
      // push() while iterating is fine: for-of visits what is appended.
      for (const child of this.children(dir)) {
        if (this.isDir[child] === 1 && affected.has(child)) {
          order.push(child);
        }
      }
    }
    for (let i = order.length - 1; i >= 0; i--) {
      if (this.pace.isDue()) yield;
      const dir = order[i] ?? GROUND;
      const children = this.children(dir);
      const files = this.countFiles(children);
      let entries = children.length;
      let needs = files === 0 ? 0 : roomFor(files);
      for (let k = files; k < children.length; k++) {
        const child = children[k] ?? 0;
        entries += this.entries[child] ?? 0;
        needs += this.needs[child] ?? 0;
      }
      this.entries[dir] = entries;
      this.needs[dir] = Math.max(1, needs);
    }
    return order;
  }

  private countFiles(children: readonly number[]): number {
    let count = 0;
    while (count < children.length && this.isDir[children[count] ?? 0] !== 1) {
      count += 1;
    }
    return count;
  }

  // ---------- laying out ----------

  private *layEverything(store: FsStore): Work<void> {
    this.divide();
    const halves = [this.north, this.south];
    const rooms = halves.map((half) => ROOM * this.needsOf(half)) as [number, number];
    let terrain = Terrain.for(spreadFor(rooms[0] + rooms[1]), ...rooms);
    for (const [i, half] of halves.entries()) {
      // How many streets there will be is only known once they are there. So the outline is made to fit: it lies between
      // the largest one that was too small, and the smallest one that was large enough.
      let room = rooms[i] ?? 0;
      let tooSmall = 0;
      let enough = Infinity;
      for (let round = 1; ; round++) {
        yield* half.reset(terrain);
        const [isDone, left] = yield* this.layRoots(half);
        const isLast = round >= (half.land < SMALL ? 2 * FITTINGS : FITTINGS);
        if (isDone && (left <= LEFT_OVER * half.land + LARGE || (isLast && room <= enough))) {
          break;
        }
        // Compared with the last request, not with the land that came of it: roads and landmarks take some of that.
        const wanted = (half.land - left) * (1 + LEFT_OVER / 2) + LARGE / 2;
        let next = isDone ? (room * wanted) / half.land : room * 1.15 + LARGE;
        if (isDone) {
          enough = Math.min(enough, room);
        } else {
          tooSmall = Math.max(tooSmall, room);
        }
        if (isLast && enough < Infinity) {
          next = enough;
        } else if (next <= tooSmall || next >= enough) {
          next = (tooSmall + enough) / 2;
        }
        room = next;
        terrain = terrain.withRoom(half.isNorth, room);
      }
      yield* this.finishHalf(store, half);
    }
    this.terrain = terrain;
    this.side = 2 * Math.max(...halves.map(({ ground: { x, width } }) => Math.max(-x, x + width)));
    this.isLaidOut = true;
  }

  /**
   * Gives each bank about half of the city. All folders stand in a line, those of the system first, and it is cut near
   * its middle: what comes before goes north. Only a large folder in which the cut lies has ground on both banks.
   */
  private divide(): void {
    this.banks.clear();
    this.divided.clear();
    const roots = this.children(GROUND);
    const isSystem = (row: number): boolean => isOfSystem(this.names[row] ?? '');
    const line = [...roots.filter(isSystem), ...roots.filter((row) => !isSystem(row))];
    const all = line.reduce((sum, row) => sum + this.needOf(row), 0);
    this.cut(line, all / 2, Math.max(LARGE, UNEVEN * all), null);
  }

  /**
   * Gives the first of these to the north, until about `left` plots are taken, and all others to the south. `home` is the
   * bank of the folder around them. Returns which banks got something.
   */
  private cut(
    line: readonly number[],
    left: number,
    uneven: number,
    home: Half | null,
  ): ReadonlySet<Half> {
    const { banks, divided, north, south } = this;
    const taken = new Set<Half>();
    for (const row of line) {
      const need = this.needOf(row);
      let half = need / 2 <= left ? north : south;
      const children = this.children(row);
      const files = this.countFiles(children);
      if (
        Math.min(left, need - left) > uneven &&
        need >= DIVISIBLE &&
        files < children.length // files stay together
      ) {
        divided.set(row, [noPart(), noPart()]);
        const room = files === 0 ? 0 : roomFor(files);
        const inside = this.cut(children.slice(files), Math.max(0, left - room), uneven, north);
        const isNorth = files > 0 || inside.has(north);
        if (isNorth && inside.has(south)) {
          if (home === null) {
            banks.set(row, north);
          }
          taken.add(north).add(south);
          left = 0;
          continue;
        }
        // All of it came to lie on the same bank.
        divided.delete(row);
        children.forEach((child) => banks.delete(child));
        half = isNorth ? north : south;
      }
      if (half !== home) {
        banks.set(row, half);
      }
      taken.add(half);
      left = half === north ? Math.max(0, left - need) : 0;
    }
    return taken;
  }

  private needOf(row: number): number {
    return this.isDir[row] === 1 ? Math.max(1, this.needs[row] ?? 1) : 1;
  }

  /** The bank on which a row lies, or will lie: that of the folder around it, if nothing else is said. */
  private bankOf(row: number): Half {
    let root = row;
    for (let at = row; at !== GROUND && at !== NONE; at = this.parentRows[at] ?? NONE) {
      const bank = this.banks.get(at);
      if (bank !== undefined) {
        return bank;
      }
      root = at;
    }
    // A new root goes where there is less so far.
    const { north, south } = this;
    const bank = this.needsOf(north) < this.needsOf(south) ? north : south;
    this.banks.set(root, bank);
    return bank;
  }

  /** What of a folder lies on this bank, in the same order as its children. */
  private childrenOn(dir: number, half: Half): readonly number[] {
    const children = this.children(dir);
    if (dir !== GROUND && !this.divided.has(dir)) {
      return children;
    }
    // New roots have no bank yet.
    const home = dir === GROUND ? undefined : this.north;
    return children.filter(
      (row) => this.divided.has(row) || (this.banks.get(row) ?? home) === half,
    );
  }

  /** How many plots one bank needs without streets, for a folder or for all of them. */
  private needsOf(half: Half, dir = GROUND): number {
    const children = this.childrenOn(dir, half);
    const files = dir === GROUND ? 0 : this.countFiles(children);
    let sum = files === 0 ? 0 : roomFor(files);
    for (let i = files; i < children.length; i++) {
      const row = children[i] ?? 0;
      sum += this.divided.has(row) ? this.needsOf(half, row) : this.needOf(row);
    }
    return sum;
  }

  private begin(half: Half, from: number, limit: number): void {
    this.half = half;
    this.cursor = from;
    this.limit = limit;
    this.isFull = false;
    this.barred.clear();
  }

  /** Lays out one side of the river. Returns whether there was room for everything, and how much land is left over. */
  private *layRoots(half: Half): Work<readonly [isDone: boolean, left: number]> {
    this.begin(half, 0, half.used);
    for (const row of this.childrenOn(GROUND, half)) {
      if (this.isDir[row] === 1) {
        yield* this.lay(row, GROUND, 1);
      } else {
        this.start[row] = this.take(GROUND, GROUND, Use.File, row);
      }
      if (this.isFull) {
        return [false, 0];
      }
    }
    // What is left is a park at the edge of the city. New roots find room there.
    const { parks } = this;
    this.fillUp(GROUND, half.used);
    return [true, this.parks - parks];
  }

  private *finishHalf(store: FsStore, half: Half): Work<void> {
    half.touch(0, half.used);
    yield* this.thin(0, half.used);
    yield* this.placeAll(store, this.childrenOn(GROUND, half), half);
    this.groundChanges += 1;
  }

  /** Gives a folder the next piece of the path. */
  private *lay(dir: number, outer: number, level: number): Work<void> {
    const isLarge = (this.needs[dir] ?? 0) >= LARGE;
    this.isLarge[dir] = isLarge ? 1 : 0;
    this.level[dir] = level;
    const from = this.cursor;
    const { parks, built } = this;
    for (let round = 1; ; round++) {
      this.cursor = from;
      this.parks = parks;
      this.built = built;
      const first = yield* this.fill(dir, isLarge ? dir : outer, isLarge);
      this.setRange(dir, this.half, first, this.cursor);
      if (this.isFull || round === ROUNDS || !this.barPieces(dir, round > ROUNDS / 2)) {
        return;
      }
    }
  }

  /**
   * Lays out the files of a folder, then its folders. Returns the first step. With `isRoomy`, some ground stays free, so
   * that what follows stays where it is when the folder grows. What the folders inside have free counts, or that of all
   * levels would add up to half of the city.
   */
  private *fill(dir: number, district: number, isRoomy: boolean): Work<number> {
    const { parks, built } = this;
    /** `coming`: how many free plots follow anyway. */
    const leaveFree = (least: number, coming = 0): void => {
      const free = this.parks - parks + coming;
      const missing = Math.ceil((this.built - built) * SPARE) - free;
      for (let i = 0; isRoomy && missing >= least && i < missing && !this.isFull; i++) {
        this.take(dir, district, Use.Park, 0);
      }
    };
    // Not all of the same size, but the same in each city with these files.
    const size = (): number => PARK.least + (this.cursor % PARK.more);
    const children = this.childrenOn(dir, this.half);
    const files = this.countFiles(children);
    let first = NOWHERE;
    const room = files === 0 ? 0 : roomFor(files);
    for (let i = 0; i < room && !this.isFull; i++) {
      if (this.pace.isDue()) yield;
      const file = i < files ? (children[i] ?? 0) : 0;
      const step = this.take(dir, district, file === 0 ? Use.Park : Use.File, file);
      if (file !== 0) {
        this.start[file] = step;
      }
      first = first === NOWHERE ? step : first;
      if (i % 64 === 63) {
        leaveFree(size(), Math.min(room - files, room - i - 1));
      }
    }
    for (let i = files; i < children.length && !this.isFull; i++) {
      const child = children[i] ?? 0;
      yield* this.lay(child, district, (this.level[dir] ?? 0) + 1);
      first = first === NOWHERE ? this.rangeOf(child, this.half)[0] : first;
      leaveFree(size());
    }
    if (children.length === 0) {
      first = this.take(dir, district, Use.Park, 0);
    }
    leaveFree(1);
    return first;
  }

  /** The rest of a folder's piece is a park. */
  private fillUp(dir: number, to: number): void {
    const { limit } = this;
    this.limit = Math.min(limit, to);
    while (this.cursor < this.limit) {
      this.take(dir, dir, Use.Park, 0);
    }
    this.limit = limit;
    this.isFull = false;
  }

  /** Uses the next plot of the path that isn't needed for a street. Returns its step. */
  private take(dir: number, district: number, use: Use, file: number): number {
    const { half } = this;
    while (this.cursor < this.limit) {
      const step = this.cursor++;
      const soil = half.soil[step];
      if (soil !== Soil.Land && soil !== Soil.Rail) {
        // Nothing is built there, but it belongs to the folder: it goes on behind a landmark or a corner of the river.
        half.set(step, FIXED[soil ?? Soil.None] ?? Use.Nothing, dir, 0, NONE);
        continue;
      }
      this.built += 1;
      const green = this.barred.size > 0 ? this.barred.get(step) : undefined;
      if (green !== undefined) {
        half.set(step, Use.Green, green, 0, NONE);
        continue;
      }
      const other = this.touching(step, district);
      if (other !== NONE) {
        half.set(step, Use.Street, this.common(other, district), 0, NONE);
        continue;
      }
      if (soil === Soil.Rail) {
        half.set(step, Use.Rail, dir, 0, district);
        continue;
      }
      half.set(step, use, dir, file, district);
      this.parks += use === Use.Park ? 1 : 0;
      return step;
    }
    this.isFull = true;
    return NOWHERE;
  }

  /** Another district that has a plot next to this one, further back on the path, or NONE. */
  private touching(step: number, district: number): number {
    const { path, district: districts } = this.half;
    const column = path.columnOf(step);
    const line = path.lineOf(step);
    // Plain loops: this runs for every plot of the city.
    for (let x = column - 1; x <= column + 1; x++) {
      for (let z = line - 1; z <= line + 1; z++) {
        const next = path.stepAt(x, z);
        if (next !== NOWHERE && next < step) {
          const other = districts[next] ?? NONE;
          if (other !== NONE && other !== district) {
            return other;
          }
        }
      }
    }
    return NONE;
  }

  /** The smallest folder that contains both. */
  common(a: number, b: number): number {
    while (a !== b) {
      if ((this.level[a] ?? 0) >= (this.level[b] ?? 0)) {
        a = this.parentRows[a] ?? GROUND;
      } else {
        b = this.parentRows[b] ?? GROUND;
      }
    }
    return a;
  }

  /**
   * A street can cut off a piece of a folder. Bars the plots of the first such piece, so that the folder has to be
   * laid out again without them. Returns false if it is connected. The largest piece stays, or with `isStuck` the last
   * one: from there, the path goes on.
   *
   * Steps that follow each other are neighbors, so it is enough to look at how the runs between the gaps touch.
   */
  private barPieces(dir: number, isStuck: boolean): boolean {
    const { half } = this;
    const { path } = half;
    const level = this.level[dir] ?? 0;
    const [from, to] = this.rangeOf(dir, half);
    let gaps = 0;
    for (let step = from; step < to; step++) {
      gaps += (this.level[half.folder[step] ?? 0] ?? 0) < level ? 1 : 0;
    }
    if (gaps === 0) {
      return false;
    }
    const runs: { readonly from: number; to: number }[] = [];
    let last: { readonly from: number; to: number } | null = null;
    for (let step = from; step < to; step++) {
      if ((this.level[half.folder[step] ?? 0] ?? 0) < level) {
        last = null;
      } else if (last === null) {
        last = { from: step, to: step + 1 };
        runs.push(last);
      } else {
        last.to = step + 1;
      }
    }
    if (runs.length < 2) {
      return false;
    }
    const pieces = runs.map((_, i) => i);
    const pieceOf = (i: number): number => {
      let at = i;
      while (pieces[at] !== at) {
        at = pieces[at] ?? at;
      }
      return at;
    };
    const runAt = (step: number): number => {
      let [low, high] = [0, runs.length - 1];
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if ((runs[middle]?.from ?? 0) <= step) {
          low = middle;
        } else {
          high = middle - 1;
        }
      }
      const run = runs[low];
      return run !== undefined && step >= run.from && step < run.to ? low : NONE;
    };
    const sizes = runs.map((run) => run.to - run.from);
    const longest = sizes.indexOf(Math.max(...sizes));
    runs.forEach((run, i) => {
      if (i === longest) {
        return; // whoever touches it finds it
      }
      for (let step = run.from; step < run.to; step++) {
        const [column, line] = [path.columnOf(step), path.lineOf(step)];
        for (const [x, z] of BESIDE) {
          const next = path.stepAt(column + x, line + z);
          if (next >= from && next < to && (next < run.from || next >= run.to)) {
            const other = runAt(next);
            if (other !== NONE) {
              pieces[pieceOf(other)] = pieceOf(i);
            }
          }
        }
      }
    });
    const totals = new Map<number, number>();
    runs.forEach((_, i) => {
      const piece = pieceOf(i);
      totals.set(piece, (totals.get(piece) ?? 0) + (sizes[i] ?? 0));
    });
    if (totals.size < 2) {
      return false;
    }
    const largest = [...totals].reduce((a, b) => (b[1] >= a[1] ? b : a))[0];
    const main = isStuck ? pieceOf(runs.length - 1) : largest;
    const apart = new Map<number, number[]>();
    runs.forEach((run, i) => {
      const piece = pieceOf(i);
      for (let step = run.from; step < run.to && piece !== main; step++) {
        if (half.district[step] !== NONE) {
          add(apart, piece, step); // streets and green can lie anywhere
        }
      }
    });
    const [first] = apart.values();
    for (const step of first ?? []) {
      this.barred.set(step, this.parentRows[dir] ?? GROUND);
    }
    return first !== undefined;
  }

  /** Leaves only the streets that connect others. Where they were wider than one plot, the rest is green. */
  private *thin(from: number, to: number): Work<void> {
    const { half } = this;
    const { path } = half;
    const isStreet = (step: number): boolean => step !== NOWHERE && half.use[step] === Use.Street;
    const open: number[] = [];
    for (let step = to - 1; step >= from; step--) {
      if (this.pace.isDue()) yield;
      if (isStreet(step)) {
        open.push(step);
      }
    }
    for (let step = open.pop(); step !== undefined; step = open.pop()) {
      if (this.pace.isDue()) yield;
      if (!isStreet(step)) {
        continue;
      }
      const [column, line] = [path.columnOf(step), path.lineOf(step)];
      const next = AROUND.map(([x, z]) => half.stepAt(column + x, line + z));
      const around = next.map(isStreet);
      const beside = [0, 2, 4, 6].filter((i) => around[i] === true);
      // Its neighbors have to reach each other around it.
      const parts = beside.filter(
        (i) => !(around[(i + 1) % 8] === true && around[(i + 2) % 8] === true),
      );
      if (beside.length >= 2 && parts.length <= 1) {
        half.use[step] = Use.Green;
        for (const i of beside) {
          const other = next[i] ?? NOWHERE;
          if (other >= from && other < to) {
            open.push(other);
          }
        }
      }
    }
  }

  // ---------- changes ----------

  /** Takes away what left. A file leaves a bare lot, and the ground of a folder goes to the one around it. */
  private release({ files, folders }: Changes): void {
    for (const { row } of files) {
      const step = this.start[row] ?? NOWHERE;
      const half = this.halfOf(row);
      if (step !== NOWHERE && half.file[step] === row) {
        half.use[step] = Use.Lot;
        half.file[step] = 0;
        half.touch(step, step + 1);
        this.groundChanges += 1;
      }
      this.forget(row);
    }
    // The deepest first, so that nothing is left to a folder that is gone.
    const levelOf = ({ row }: Leaver): number => this.level[row] ?? 0;
    for (const { row, parent, inside } of [...folders].sort((a, b) => levelOf(b) - levelOf(a))) {
      const level = this.level[row] ?? 0;
      let district = parent;
      while (district !== GROUND && district !== NONE && this.isLarge[district] !== 1) {
        district = this.parentRows[district] ?? NONE;
      }
      for (const half of this.halvesOf(row)) {
        const [from, to] = this.rangeOf(row, half);
        for (let step = Math.max(0, from); step < to; step++) {
          if ((this.level[half.folder[step] ?? 0] ?? 0) >= level) {
            const soil = half.soil[step];
            if (soil === Soil.Land || soil === Soil.Rail) {
              const use = soil === Soil.Rail ? Use.Rail : Use.Park;
              half.set(step, use, parent, 0, Math.max(GROUND, district));
            } else {
              half.set(step, half.use[step] as Use, parent, 0, NONE);
            }
          }
        }
        this.groundChanges += from === NOWHERE ? 0 : 1;
      }
      this.forget(row);
      const open = [...inside];
      for (const gone of open) {
        this.forget(gone);
        for (const child of this.children(gone)) {
          open.push(child);
        }
      }
    }
  }

  /** Has no place any more. */
  private forget(row: number): void {
    this.banks.delete(row);
    this.divided.delete(row);
    this.start[row] = NOWHERE;
    this.end[row] = NOWHERE;
    this.isLarge[row] = 0;
    this.sections[row] = 0;
    this.floors[row] = 0;
    this.place(row, 0, 0, 0, 0, 0);
    this.top[row] = 0;
  }

  /** Finds a place for whoever has none. `dirs` are the folders with changes, parents first. */
  private settle(
    store: FsStore,
    dirs: readonly number[],
    isHurried: boolean,
    isSteady: boolean,
  ): void {
    /** The free plots of folders, the first one last. */
    const free = new Map<number, number[]>();
    const freePlot = (dir: number): number | undefined => {
      let plots = free.get(dir);
      if (plots === undefined) {
        plots = [];
        const { use, folder } = this.halfOf(dir);
        const [from, to] = this.rangeOf(dir);
        for (let step = to - 1; step >= from; step--) {
          if (folder[step] === dir && (use[step] === Use.Park || use[step] === Use.Lot)) {
            plots.push(step);
          }
        }
        free.set(dir, plots);
      }
      return plots.pop();
    };
    const full = new Set<number>();
    for (const dir of dirs) {
      if (dir !== GROUND && this.start[dir] === NOWHERE) {
        continue; // whoever is around it is laid out again
      }
      for (const row of this.children(dir)) {
        if (this.start[row] !== NOWHERE) {
          continue;
        }
        // Like a file, a folder with one thing in it needs a single plot.
        const isSmall = this.isDir[row] !== 1 || this.needs[row] === 1;
        const step = dir !== GROUND && isSmall ? freePlot(dir) : undefined;
        if (step === undefined) {
          full.add(dir === GROUND ? row : dir);
          if (dir !== GROUND) {
            break;
          }
          continue; // the next root can lie on the other bank
        }
        if (this.isDir[row] === 1) {
          this.occupy(store, row, step);
        } else {
          this.build(store, dir, row, step);
        }
      }
    }
    if (isSteady) {
      return;
    }
    const isLaid = new Set<number>();
    this.hurry = isHurried ? LONG : Infinity;
    const levels = [...full].map((dir) => [dir, this.level[dir] ?? 0] as const);
    for (const [dir] of levels.sort((a, b) => a[1] - b[1])) {
      if (!this.makeRoom(store, dir, isLaid)) {
        this.isCrowded = true; // a new city has room for all of them, so there is no need to try the others
        return;
      }
    }
  }

  /** Puts a file on a free plot. */
  private build(store: FsStore, dir: number, row: number, step: number): void {
    const half = this.halfOf(dir);
    this.start[row] = step;
    this.isNorth[row] = half.isNorth ? 1 : 0;
    half.set(step, Use.File, dir, row, half.district[step] ?? GROUND);
    this.groundChanges += 1;
    this.placeFile(store, row);
  }

  /** Puts a folder with no more than one thing in it on a free plot. */
  private occupy(store: FsStore, dir: number, step: number): void {
    const parent = this.parentRows[dir] ?? GROUND;
    const half = this.halfOf(parent);
    this.start[dir] = step;
    this.end[dir] = step + 1;
    this.level[dir] = (this.level[parent] ?? 0) + 1;
    this.isNorth[dir] = half.isNorth ? 1 : 0;
    half.set(step, Use.Park, dir, 0, half.district[step] ?? GROUND);
    this.groundChanges += 1;
    this.placePlot(dir);
    const [child] = this.children(dir);
    if (child === undefined) {
      return;
    }
    if (this.isDir[child] === 1) {
      this.occupy(store, child, step);
    } else {
      this.build(store, dir, child, step);
    }
  }

  /**
   * Lays out the smallest large folder around `dir` that has enough room, unless that was done already. Returns
   * false if that takes too long.
   */
  private makeRoom(store: FsStore, dir: number, isLaid: Set<number>): boolean {
    const half = this.bankOf(dir);
    const around: number[] = [];
    for (let at = dir; at !== GROUND; at = this.parentRows[at] ?? GROUND) {
      if (isLaid.has(plotOf(half, at))) {
        return true;
      }
      if (this.isLarge[at] === 1) {
        around.push(at);
      }
    }
    for (const large of around) {
      const [from, to] = this.rangeOf(large, half);
      this.hurry -= to - from;
      if (this.hurry < 0) {
        return false;
      }
      if (this.layAgain(store, large, half)) {
        isLaid.add(plotOf(half, large));
        return true;
      }
    }
    this.hurry -= half.used;
    if (this.hurry < 0) {
      return false;
    }
    if (this.hurry !== Infinity && this.needsOf(half) * TIGHT > half.land) {
      return false; // the city has to reach further, which is left to whoever builds a new one
    }
    if (finish(this.layRoots(half))[0]) {
      finish(this.finishHalf(store, half));
      this.childrenOn(GROUND, half).forEach((row) => isLaid.add(plotOf(half, row)));
      return true;
    }
    finish(this.layEverything(store));
    for (const side of [this.north, this.south]) {
      this.childrenOn(GROUND, side).forEach((row) => isLaid.add(plotOf(side, row)));
    }
    return true;
  }

  /** Lays out a large folder on the piece of the path that it has there. Returns false if that is too short. */
  private layAgain(store: FsStore, dir: number, half: Half): boolean {
    const [from, to] = this.rangeOf(dir, half);
    this.begin(half, from, to);
    let isRoomy = true;
    for (let round = 1; ; round++) {
      this.cursor = from;
      let first = finish(this.fill(dir, dir, isRoomy));
      if (this.isFull && isRoomy) {
        // Without small parks, it may still fit.
        isRoomy = false;
        this.begin(half, from, to);
        first = finish(this.fill(dir, dir, isRoomy));
      }
      if (this.isFull) {
        return false; // whoever is around it writes over all of this
      }
      this.setRange(dir, half, first, to);
      this.fillUp(dir, to);
      if (round === ROUNDS || !this.barPieces(dir, round > ROUNDS / 2)) {
        break;
      }
    }
    finish(this.thin(from, to));
    finish(this.placeAll(store, [dir], half));
    this.widen(dir);
    this.groundChanges += 1;
    return true;
  }

  // ---------- houses ----------

  /** Finds the houses again wherever files came, went, or became other ones. */
  private merge(store: FsStore, touched: readonly number[]): void {
    /** Blocks of the path, twice their number, plus 1 in the north. */
    const blocks = new Set<number>();
    const note = (plot: number): void => {
      if (plot >= 0) {
        blocks.add(2 * blockOf(plot >> 1) + (plot & 1));
      }
    };
    for (const rows of [touched, this.changed]) {
      for (const row of rows) {
        note(this.plots[row] ?? NOWHERE);
        const step = this.start[row] ?? NOWHERE;
        const plot = step === NOWHERE ? NOWHERE : plotOf(this.halfOf(row), step);
        this.plots[row] = plot;
        note(plot); // a new folder can take a bare lot too
      }
    }
    for (const half of [this.north, this.south]) {
      half.takeFilled().forEach((step) => {
        note(plotOf(half, step));
      });
    }
    for (const block of blocks) {
      this.mergeBlock(store, (block & 1) === 1 ? this.north : this.south, block >> 1);
    }
  }

  private *mergeAll(store: FsStore): Work<void> {
    for (const half of [this.north, this.south]) {
      for (let block = 0; block * BLOCK < half.used; block++) {
        if (block % 64 === 0) yield;
        this.mergeBlock(store, half, block);
      }
    }
  }

  private mergeBlock(store: FsStore, half: Half, block: number): void {
    mergeBlock(half, block, this.floors, this.buildings, (row, step, section) => {
      this.plots[row] = plotOf(half, step);
      this.placeSection(store, row, section);
    });
  }

  /** All files in the house of a file, itself included. */
  houseOf(row: number): readonly number[] {
    const half = this.halfOf(row);
    const { path } = half;
    const house = [row];
    for (const other of house) {
      const step = this.start[other] ?? 0;
      const joined = joinedOf(this.sections[other] ?? 0);
      NEIGHBORS.slice(0, 4).forEach(([x, z], bit) => {
        if ((joined & (1 << bit)) !== 0) {
          const line = path.lineOf(step) + (half.isNorth ? -z : z);
          const next = half.file[path.stepAt(path.columnOf(step) + x, line)] ?? 0;
          if (!house.includes(next)) {
            house.push(next);
          }
        }
      });
    }
    return house;
  }

  // ---------- boxes ----------

  /** Gives everything inside of `roots` its box. */
  private *placeAll(store: FsStore, roots: readonly number[], half: Half): Work<void> {
    const isNorth = half.isNorth ? 1 : 0;
    const dirs = roots.filter((row) => this.isDir[row] === 1);
    for (const row of roots) {
      if (this.isDir[row] !== 1) {
        this.isNorth[row] = isNorth;
        this.placeFile(store, row, false);
      }
    }
    for (const dir of dirs) {
      for (const row of this.childrenOn(dir, half)) {
        if (this.pace.isDue()) yield;
        if (this.isDir[row] === 1) {
          dirs.push(row);
        } else {
          this.isNorth[row] = isNorth;
          this.placeFile(store, row, false);
        }
      }
    }
    const { path } = half;
    for (let i = dirs.length - 1; i >= 0; i--) {
      if (this.pace.isDue()) yield;
      const dir = dirs[i] ?? 0;
      const [from, to] = this.rangeOf(dir, half);
      let step = from;
      let top = FLOOR;
      let left = Infinity;
      let right = -Infinity;
      let near = Infinity;
      let far = -Infinity;
      let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
      const include = (until: number): void => {
        for (; step < until; step++) {
          if (half.use[step] === Use.Nothing) {
            continue;
          }
          const column = path.columnOf(step);
          const line = path.lineOf(step);
          left = Math.min(left, column);
          right = Math.max(right, column);
          near = Math.min(near, line);
          far = Math.max(far, line);
        }
      };
      // The folders inside have their boxes already. What lies between their pieces is its own.
      for (const row of this.childrenOn(dir, half)) {
        top = Math.max(top, this.top[row] ?? 0);
        if (this.isDir[row] === 1) {
          const [start, end] = this.rangeOf(row, half);
          include(start);
          step = Math.max(step, end);
          const part = this.partOf(row, half);
          if (part !== undefined) {
            x0 = Math.min(x0, part.box[0]);
            x1 = Math.max(x1, part.box[1]);
            z0 = Math.min(z0, part.box[2]);
            z1 = Math.max(z1, part.box[3]);
            continue;
          }
          x0 = Math.min(x0, this.x[row] ?? 0);
          x1 = Math.max(x1, (this.x[row] ?? 0) + (this.width[row] ?? 0));
          z0 = Math.min(z0, this.z[row] ?? 0);
          z1 = Math.max(z1, (this.z[row] ?? 0) + (this.depth[row] ?? 0));
        }
      }
      include(to);
      if (left <= right) {
        x0 = Math.min(x0, half.xOf(left));
        x1 = Math.max(x1, half.xOf(right) + CELL);
        z0 = Math.min(z0, half.zOf(near), half.zOf(far));
        z1 = Math.max(z1, half.zOf(near) + CELL, half.zOf(far) + CELL);
      }
      const parts = this.divided.get(dir);
      const part = this.partOf(dir, half);
      if (parts !== undefined && part !== undefined) {
        part.box = [x0, x1, z0, z1];
        part.top = top;
        top = Math.max(...parts.map((one) => one.top));
        x0 = Math.min(...parts.map(({ box }) => box[0]));
        x1 = Math.max(...parts.map(({ box }) => box[1]));
        z0 = Math.min(...parts.map(({ box }) => box[2]));
        z1 = Math.max(...parts.map(({ box }) => box[3]));
      }
      this.top[dir] = top;
      this.place(dir, x0, z0, x1 - x0, z1 - z0, 0);
    }
  }

  /** The box of a file, on the plot that it has. merge() finds out later whether it is in the right house. */
  private placeFile(store: FsStore, row: number, isLonely = true): void {
    const step = this.start[row] ?? NOWHERE;
    if (step === NOWHERE) {
      return;
    }
    const size = store.sizes[row] ?? 0;
    const floors = floorsOf(this.buildings[row] ?? Building.Unknown, size);
    this.floors[row] = floors;
    const isHere = this.plots[row] === plotOf(this.halfOf(row), step);
    this.placeSection(store, row, isHere && floors !== 0 ? (this.sections[row] ?? 0) : 0);
    // Whether it stands alone or not: for the folders around it, this is only the most that is possible.
    const height = Math.max(
      buildingHeight(size),
      floors === 0 ? 0 : sectionHeight(floors, 0) * METER,
    );
    this.top[row] = FLOOR + height;
    if (isLonely) {
      this.widen(row);
    }
  }

  /** The box of a file as this part of a house, or of one that stands alone. */
  private placeSection(store: FsStore, row: number, section: number): void {
    const half = this.halfOf(row);
    const step = this.start[row] ?? 0;
    const x = half.xOf(half.path.columnOf(step));
    const z = half.zOf(half.path.lineOf(step));
    if (this.sections[row] !== section) {
      this.sections[row] = section;
      this.changed.push(row);
    }
    if (section === 0) {
      const margin = (CELL - HOUSE) / 2;
      const height = buildingHeight(store.sizes[row] ?? 0);
      this.place(row, x + margin, z + margin, HOUSE, HOUSE, height);
      return;
    }
    const print = footprintOf(section);
    const height = sectionHeight(this.floors[row] ?? 0, section) * METER;
    this.place(row, x + print.x, z + print.z, print.width, print.depth, height);
  }

  /** The box of a folder on a single plot. */
  private placePlot(dir: number): void {
    const half = this.halfOf(dir);
    const step = this.start[dir] ?? 0;
    const { path } = half;
    this.top[dir] = FLOOR;
    this.place(dir, half.xOf(path.columnOf(step)), half.zOf(path.lineOf(step)), CELL, CELL, 0);
  }

  /** Raises the folders around a row, if it is higher than all before. They sink when they are laid out again. */
  private widen(row: number): void {
    const top = this.top[row] ?? 0;
    for (let at = this.parentRows[row] ?? NONE; at > GROUND; at = this.parentRows[at] ?? NONE) {
      if ((this.top[at] ?? 0) >= top) {
        return;
      }
      this.top[at] = top;
    }
  }

  /** Sets a row's box, and notes it if it is another one. */
  private place(
    row: number,
    x: number,
    z: number,
    width: number,
    depth: number,
    height: number,
  ): void {
    const base = width === 0 ? 0 : FLOOR;
    // The columns are float32, so the new values are rounded the same way before comparing.
    if (
      this.x[row] === Math.fround(x) &&
      this.z[row] === Math.fround(z) &&
      this.width[row] === Math.fround(width) &&
      this.depth[row] === Math.fround(depth) &&
      this.base[row] === Math.fround(base) &&
      this.height[row] === Math.fround(height)
    ) {
      return;
    }
    this.x[row] = x;
    this.z[row] = z;
    this.width[row] = width;
    this.depth[row] = depth;
    this.base[row] = base;
    this.height[row] = height;
    this.changed.push(row);
  }

  private *reserve(capacity: number): Work<void> {
    const old = this.x.length;
    if (capacity <= old) {
      return;
    }
    const grown = <T extends Float32Array | Uint32Array | Int32Array | Uint16Array | Uint8Array>(
      from: T,
      to: T,
    ): T => {
      to.set(from);
      return to;
    };
    this.x = grown(this.x, new Float32Array(capacity));
    this.z = grown(this.z, new Float32Array(capacity));
    this.width = grown(this.width, new Float32Array(capacity));
    this.depth = grown(this.depth, new Float32Array(capacity));
    this.base = grown(this.base, new Float32Array(capacity));
    yield;
    this.height = grown(this.height, new Float32Array(capacity));
    this.top = grown(this.top, new Float32Array(capacity));
    this.entries = grown(this.entries, new Uint32Array(capacity));
    this.needs = grown(this.needs, new Uint32Array(capacity));
    this.level = grown(this.level, new Uint16Array(capacity));
    yield;
    this.isDir = grown(this.isDir, new Uint8Array(capacity));
    this.buildings = grown(this.buildings, new Uint8Array(capacity));
    this.floors = grown(this.floors, new Uint8Array(capacity));
    this.sections = grown(this.sections, new Uint16Array(capacity));
    this.plots = grown(this.plots, new Int32Array(capacity).fill(NOWHERE, old));
    this.isLarge = grown(this.isLarge, new Uint8Array(capacity));
    this.isNorth = grown(this.isNorth, new Uint8Array(capacity));
    yield;
    this.start = grown(this.start, new Int32Array(capacity).fill(NOWHERE, old));
    this.end = grown(this.end, new Int32Array(capacity).fill(NOWHERE, old));
    this.parentRows = grown(this.parentRows, new Int32Array(capacity).fill(NONE, old));
  }
}

function add(lists: Map<number, number[]>, key: number, value: number): void {
  const list = lists.get(key);
  if (list === undefined) {
    lists.set(key, [value]);
  } else {
    list.push(value);
  }
}

/** What a ray hits, and how far away it is. */
export interface Hit {
  readonly row: number;
  readonly distance: number;
}

/** The box of a row. */
export function boxOf(layout: CityLayout, row: number): Box {
  return {
    x: layout.x[row] ?? 0,
    z: layout.z[row] ?? 0,
    width: layout.width[row] ?? 0,
    depth: layout.depth[row] ?? 0,
    base: layout.base[row] ?? 0,
    height: layout.height[row] ?? 0,
  };
}

/** The first building or piece of ground that a ray from above hits, or null. Goes from plot to plot along the ray. */
export function pickRow(layout: CityLayout, ray: Ray): Hit | null {
  const { origin, direction } = ray;
  if (direction.y >= 0) {
    return null;
  }
  const down = (y: number): number => Math.max(0, (y - origin.y) / direction.y);
  const highest = Math.max(FLOOR, ...layout.children(GROUND).map((row) => layout.top[row] ?? 0));
  const end = down(FLOOR);
  let best: Hit | null = null;
  for (const half of [layout.north, layout.south]) {
    let at = down(highest);
    let column = half.columnAt(origin.x + at * direction.x);
    let line = half.lineAt(origin.z + at * direction.z);
    const right = Math.sign(direction.x);
    const away = Math.sign(direction.z) * (half.isNorth ? -1 : 1);
    while (at <= end && (best === null || at < best.distance)) {
      const step = half.stepAt(column, line);
      const row = step === NOWHERE ? 0 : (half.file[step] ?? 0);
      if (row !== 0) {
        const distance = hitBox(boxOf(layout, row), ray);
        if (distance < (best?.distance ?? Infinity)) {
          best = { row, distance };
        }
      }
      // Where the ray leaves this plot, to the side or to the front.
      const x = half.xOf(right > 0 ? column + 1 : column);
      const z = half.zOf(line) + (direction.z > 0 ? CELL : 0);
      const [toX, toZ] = [
        right === 0 ? Infinity : (x - origin.x) / direction.x,
        away === 0 ? Infinity : (z - origin.z) / direction.z,
      ];
      if (Math.min(toX, toZ) > end) {
        const folder = step === NOWHERE ? GROUND : (half.folder[step] ?? GROUND);
        if (folder !== GROUND && end < (best?.distance ?? Infinity)) {
          best = { row: folder, distance: end };
        }
        break;
      }
      if (toX < toZ) {
        at = toX;
        column += right;
      } else {
        at = toZ;
        line += away;
      }
    }
  }
  return best;
}
