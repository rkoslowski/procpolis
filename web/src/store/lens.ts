import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { GROUND, type FsStore } from './fs-store';
import { fileType, FileType, SETGID, SETUID, STICKY, WRITE_BY_OTHERS } from './mode';
import { mountAt, type Mount } from './mounts';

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
];

/**
 * Colors every root by the type of its filesystem. The collector never crosses into another
 * mount, so everything below a root is on the same one.
 */
export function filesystemLens(store: FsStore, mounts: readonly Mount[]): Lens {
  const typeByRoot = new Map<number, string>();
  for (let row = 1; row < store.rowCount; row++) {
    if (store.parents[row] === 0 && isDir(store, row)) {
      const type = mountAt(mounts, store.names[row] ?? '')?.fsType;
      if (type !== undefined) {
        typeByRoot.set(row, type);
      }
    }
  }
  const categories = [...new Set(typeByRoot.values())].sort();
  return {
    label: 'Filesystem',
    categories,
    classify: (current, row) => {
      let root = row;
      // The limit ends the walk even if a broken stream made directories contain each other.
      for (let steps = 0; steps < 4096; steps++) {
        const parent = current.indexOf(current.parents[root] ?? 0) ?? GROUND;
        if (parent === GROUND) {
          return categories.indexOf(typeByRoot.get(root) ?? '');
        }
        root = parent;
      }
      return NONE;
    },
  };
}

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
