import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { FsAttrs } from '../protocol/generated/procpolis/proto/fs-attrs.js';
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

const hasAttr = (store: FsStore, row: number, attr: FsAttrs) =>
  ((store.attrs[row] ?? 0) & attr) !== 0;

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

export const LENSES: readonly Lens[] = [
  {
    label: 'setuid, setgid, sticky',
    categories: ['setuid file', 'setgid file', 'setgid folder', 'sticky folder'],
    classify: (store, row) => {
      const mode = store.modes[row] ?? 0;
      if (isDir(store, row)) {
        return mode & STICKY ? 3 : mode & SETGID ? 2 : NONE;
      }
      return mode & SETUID ? 0 : mode & SETGID ? 1 : NONE;
    },
  },
  {
    label: 'World-writable',
    categories: ['file', 'folder', 'sticky folder (only owners delete)'],
    classify: (store, row) => {
      const mode = store.modes[row] ?? 0;
      // A symlink always has mode 777; what counts is the mode of its target.
      if (!(mode & WRITE_BY_OTHERS) || fileType(mode) === FileType.Symlink) {
        return NONE;
      }
      return isDir(store, row) ? (mode & STICKY ? 2 : 1) : 0;
    },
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
    label: 'Hard links',
    categories: ['file with several names'],
    classify: (store, row) => (!isDir(store, row) && (store.links[row] ?? 0) > 1 ? 0 : NONE),
  },
  {
    label: 'Symbolic links',
    categories: ['link', 'broken link'],
    classify: (store, row) =>
      fileType(store.modes[row] ?? 0) !== FileType.Symlink
        ? NONE
        : hasAttr(store, row, FsAttrs.BrokenLink)
          ? 1
          : 0,
  },
  {
    label: 'File capabilities',
    categories: ['program with extra rights', 'only inside a container'],
    classify: (store, row) => {
      const granted = store.capabilities.get(row);
      return granted === undefined ? NONE : granted.rootUid === 0 ? 0 : 1;
    },
  },
  {
    label: 'SELinux file labels',
    categories: LABEL_CATEGORIES,
    classify: (store, row) => labelCategory(store.labelOf(row)),
  },
  {
    label: 'ACLs and extended attributes',
    categories: ['extra rights (ACL)', 'folder that hands rights down', 'other attributes'],
    classify: (store, row) => {
      const acl = store.acls.get(row);
      if (acl !== undefined) {
        return acl.access.length > 0 ? 0 : 1;
      }
      return store.xattrs.has(row) ? 2 : NONE;
    },
  },
  {
    label: 'Sparse files',
    categories: ['file with holes'],
    classify: (store, row) => (isSparse(store, row) ? 0 : NONE),
  },
  {
    label: 'Hidden files',
    categories: ['hidden file', 'hidden folder'],
    // Only the name makes it hidden, so this doesn't include what is inside a hidden folder.
    classify: (store, row) =>
      (store.names[row] ?? '').startsWith('.') ? (isDir(store, row) ? 1 : 0) : NONE,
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

/** Filesystems that live in memory and are gone after a restart. */
const VOLATILE = ['tmpfs', 'devtmpfs', 'ramfs'];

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
  {
    label: 'Immutable, append-only',
    create: (store, mounts) => {
      const byRoot = mountsByRoot(store, mounts);
      return {
        label: 'Immutable, append-only',
        // Image filesystems call every file immutable. Kept apart, so that they don't bury the
        // few files that someone has locked.
        categories: ['immutable', 'append-only', 'in a read-only filesystem'],
        classify: (current, row) => {
          if (hasAttr(current, row, FsAttrs.Immutable)) {
            return byRoot.get(rootOf(current, row))?.fsReadOnly === true ? 2 : 0;
          }
          return hasAttr(current, row, FsAttrs.AppendOnly) ? 1 : NONE;
        },
      };
    },
  },
  {
    label: 'In memory only',
    create: (store, mounts) => {
      const byRoot = mountsByRoot(store, mounts);
      return {
        label: 'In memory only',
        categories: ['shared memory', 'semaphore', 'other file or folder'],
        classify: (current, row) => {
          const mount = byRoot.get(rootOf(current, row));
          if (mount === undefined || !VOLATILE.includes(mount.fsType)) {
            return NONE;
          }
          // POSIX shared memory is nothing but files in this place: shm_open("/x") opens
          // /dev/shm/x, and sem_open("/x") opens /dev/shm/sem.x (shm_overview(7)).
          const shared = mount.point === '/dev/shm' && !isDir(current, row);
          return !shared ? 2 : (current.names[row] ?? '').startsWith('sem.') ? 1 : 0;
        },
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
