import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { GROUND, type FsStore } from './fs-store';
import { fileType, FileType, SETGID, SETUID, STICKY, WRITE_BY_OTHERS } from './mode';
import { mountAt, type Mount } from './mounts';
import type { ProcessStore } from './processes';
import { LABEL_CATEGORIES, labelCategory } from './xattrs';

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

const FILE_TYPES = [
  FileType.Symlink,
  FileType.Socket,
  FileType.Pipe,
  FileType.BlockDevice,
  FileType.CharDevice,
  FileType.Regular,
];

/** More rights than owner, group and others say, from the most to the least dangerous. */
export const RIGHTS_CATEGORIES = [
  'runs as its owner (setuid)',
  'runs as its group (setgid)',
  'program with capabilities',
  'anyone may change it',
  'anyone may add, only owners delete (sticky)',
  'extra rights for some (ACL)',
  'folder hands its group down (setgid)',
] as const;

/** The first category of RIGHTS_CATEGORIES that `row` has, or NONE. */
export function rightsCategory(store: FsStore, row: number): number {
  const mode = store.modes[row] ?? 0;
  const folder = isDir(store, row);
  if (!folder && mode & SETUID) {
    return 0;
  }
  if (!folder && mode & SETGID) {
    return 1;
  }
  if (store.capabilities.has(row)) {
    return 2;
  }
  // A symlink always has mode 777; what counts is the mode of its target.
  if (mode & WRITE_BY_OTHERS && fileType(mode) !== FileType.Symlink) {
    return folder && mode & STICKY ? 4 : 3;
  }
  if (store.acls.has(row)) {
    return 5;
  }
  return folder && mode & SETGID ? 6 : NONE;
}

export const LENSES: readonly Lens[] = [
  {
    label: 'More rights, or anyone may change it',
    categories: RIGHTS_CATEGORIES,
    classify: rightsCategory,
  },
  {
    label: 'File type',
    categories: [
      'symbolic link',
      'socket',
      'named pipe',
      'block device',
      'character device',
      'regular file',
    ],
    classify: (store, row) =>
      (FILE_TYPES as readonly number[]).indexOf(fileType(store.modes[row] ?? 0)),
  },
  {
    label: 'SELinux file labels',
    categories: LABEL_CATEGORIES,
    classify: (store, row) => labelCategory(store.labelOf(row)),
  },
];

/** The files that processes run at the moment. */
export const runningLens = (processes: ProcessStore): Lens => ({
  label: 'Running programs',
  categories: ['running program'],
  classify: (store, row) => (processes.isRunning(store.ids[row] ?? 0) ? 0 : NONE),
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
    this.update(Array.from({ length: store.rowCount - 1 }, (_, i) => i + 1));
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
