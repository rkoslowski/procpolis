import type { Work } from '../layout/work';
import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { GROUND, type FsStore } from './fs-store';
import { fileType, FileType, SETGID, SETUID, WRITE_BY_OTHERS } from './mode';
import { mountAt, type Mount } from './mounts';
import type { ProcessStore } from './processes';
import { CONTENT_CATEGORIES, contentCategory } from './content';

// A lens colors the city by one property. It sorts every entity into one of a few categories, or
// into none. Everything else (colors, counts, the list of matches) works the same for all lenses,
// so a new one is a few lines here.

export interface Lens {
  readonly label: string;
  readonly categories: readonly string[];
  /** The index of the category of `row`, or NONE. */
  readonly classify: (store: FsStore, row: number) => number;
}

export const NONE = -1;

const isDir = (store: FsStore, row: number) => store.kinds[row] === EntityKind.Dir;

/**
 * Whether a file takes less space than its size promises. Reading the missing parts gives zeros.
 * shortcut: on a filesystem that reports compressed sizes (ZFS, f2fs) this also finds compressed
 * files; asking for the holes themselves (SEEK_HOLE) needs an open file, so it isn't free.
 */
export function isSparse(store: FsStore, row: number): boolean {
  const regular = fileType(store.modes[row] ?? 0) === FileType.Regular;
  return regular && (store.allocated[row] ?? 0) < (store.sizes[row] ?? 0);
}

/** More rights than owner, group and others say. The inspector says which. */
const RIGHTS_CATEGORIES = [
  'runs with extra rights',
  'anyone may change it',
  'extra rights for some users',
] as const;

function rightsCategory(store: FsStore, row: number): number {
  const mode = store.modes[row] ?? 0;
  const folder = isDir(store, row);
  if ((!folder && mode & (SETUID | SETGID)) || store.capabilities.has(row)) {
    return 0;
  }
  // A symlink always has mode 777; what counts is the mode of its target.
  if (mode & WRITE_BY_OTHERS && fileType(mode) !== FileType.Symlink) {
    return 1;
  }
  return store.acls.has(row) || (folder && mode & SETGID) ? 2 : NONE;
}

const HOUR = 3600;
const RECENT: readonly (readonly [label: string, seconds: number])[] = [
  ['in the last hour', HOUR],
  ['in the last day', 24 * HOUR],
  ['in the last week', 7 * 24 * HOUR],
];

/** When files were changed. It gets older by itself, so it has to be applied again from time to time. */
export const recentLens = (now: () => number): Lens => ({
  label: 'Recently changed',
  categories: RECENT.map(([label]) => label),
  // A folder changes with everything in it, and would cover its files with its color.
  classify: (store, row) =>
    isDir(store, row)
      ? NONE
      : RECENT.findIndex(([, seconds]) => now() / 1000 - (store.mtimes[row] ?? 0) < seconds),
});

/** `now` is the date, as in Date.now(). For a recording, that is when it was made. */
export const lensesAt = (now: () => number): readonly Lens[] => [
  { label: 'Kind of file', categories: CONTENT_CATEGORIES, classify: contentCategory },
  recentLens(now),
  { label: 'Security', categories: RIGHTS_CATEGORIES, classify: rightsCategory },
];
export const LENSES = lensesAt(Date.now);

/** The files that processes run at the moment, and those whose code they have loaded. */
export const runningLens = (processes: ProcessStore): Lens => ({
  label: 'Running programs',
  categories: ['running program', 'library in use'],
  classify: (store, row) => {
    const id = store.ids[row] ?? 0;
    return processes.isRunning(id) ? 0 : processes.isLoaded(id) ? 1 : NONE;
  },
});

/** A lens that needs the mount table, and so has to be made again when that changes. */
export interface MountLens {
  readonly label: string;
  readonly create: (store: FsStore, mounts: readonly Mount[]) => Lens;
}

/**
 * The row of the root that `row` stands in. The collector never crosses into another mount, so
 * everything below a root is on the same filesystem.
 */
function rootOf(store: FsStore, row: number): number {
  let root = row;
  // The limit ends the walk even if a broken stream made directories contain each other.
  for (let steps = 0; steps < 4096; steps++) {
    const parent = store.indexOf(store.parents[root] ?? 0) ?? GROUND;
    if (parent === GROUND) {
      return root;
    }
    root = parent;
  }
  return GROUND;
}

/** The mount of every root. */
function mountsByRoot(store: FsStore, mounts: readonly Mount[]): Map<number, Mount> {
  const result = new Map<number, Mount>();
  for (let row = 1; row < store.rowCount; row++) {
    if (store.parents[row] === 0 && isDir(store, row)) {
      const mount = mountAt(mounts, store.names[row] ?? '');
      if (mount !== undefined) {
        result.set(row, mount);
      }
    }
  }
  return result;
}

export const MOUNT_LENSES: readonly MountLens[] = [
  {
    label: 'Filesystem',
    create: (store, mounts) => {
      const byRoot = mountsByRoot(store, mounts);
      const categories = [...new Set([...byRoot.values()].map(({ fsType }) => fsType))].sort();
      return {
        label: 'Filesystem',
        categories,
        classify: (current, row) =>
          categories.indexOf(byRoot.get(rootOf(current, row))?.fsType ?? ''),
      };
    },
  },
];

/** So many files are sorted at once. */
const PORTION = 4096;

/** A lens applied to a store: the category of every row, and how many there are of each. */
export class LensView {
  readonly counts: number[];
  /** Category + 1, so that a new row starts as "none". */
  private assigned = new Uint8Array(0);

  constructor(
    readonly lens: Lens,
    private readonly store: FsStore,
  ) {
    this.counts = lens.categories.map(() => 0);
  }

  /** Sorts all files, again if need be. Returns those that are in another category now. */
  *sort(): Work<number[]> {
    const changed: number[] = [];
    for (let from = 1; from < this.store.rowCount; from += PORTION) {
      const length = Math.min(PORTION, this.store.rowCount - from);
      for (const row of this.update(Array.from({ length }, (_, i) => from + i))) {
        changed.push(row);
      }
      yield;
    }
    return changed;
  }

  category(row: number): number {
    return (this.assigned[row] ?? 0) - 1;
  }

  /** Sorts `rows` again after they changed. Returns those that are in another category now. */
  update(rows: readonly number[]): number[] {
    if (this.assigned.length < this.store.ids.length) {
      const larger = new Uint8Array(this.store.ids.length);
      larger.set(this.assigned);
      this.assigned = larger;
    }
    const changed: number[] = [];
    for (const row of rows) {
      const before = this.category(row);
      const alive = this.store.kinds[row] !== EntityKind.Unknown;
      const now = alive ? this.lens.classify(this.store, row) : NONE;
      if (now === before) {
        continue;
      }
      this.assigned[row] = now + 1;
      if (before !== NONE) {
        this.counts[before] = (this.counts[before] ?? 0) - 1;
      }
      if (now !== NONE) {
        this.counts[now] = (this.counts[now] ?? 0) + 1;
      }
      changed.push(row);
    }
    return changed;
  }

  /** The first `limit` rows in a category. */
  matches(category: number, limit: number): number[] {
    const rows: number[] = [];
    for (let row = 1; row < this.store.rowCount && rows.length < limit; row++) {
      if (this.category(row) === category) {
        rows.push(row);
      }
    }
    return rows;
  }
}
