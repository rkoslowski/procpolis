import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import type { FsColumns } from '../protocol/reader';
import type { FsStore } from './fs-store';

export interface Change {
  readonly id: number;
  /** Where it is, or was. Display it only through sanitize/. */
  readonly path: string;
  readonly kind: 'new' | 'changed' | 'moved' | 'deleted';
  /** When the browser heard of it, in milliseconds since the Unix epoch. */
  readonly at: number;
}

/** The last few things that happened to files and folders. */
export class ChangeLog {
  private changes: Change[] = [];

  constructor(private readonly limit: number) {}

  /** Newest first. */
  get recent(): readonly Change[] {
    return this.changes;
  }

  /**
   * Applies a live frame to the store and records what it changed. Both happen here because the
   * old name of a moved file and the path of a deleted one are gone afterwards.
   *
   * A folder that appears or disappears counts once, not once more for everything inside it.
   */
  apply(store: FsStore, changed: FsColumns | null, deleted: Uint32Array | null, at: number): void {
    const gone = new Set(deleted);
    const goneNow = new Set<string>();
    const found: Change[] = [];
    for (const id of deleted ?? []) {
      const row = store.indexOf(id);
      if (row !== undefined && !gone.has(store.parents[row] ?? 0)) {
        const path = store.pathOf(row);
        goneNow.add(path);
        found.push({ id, path, kind: 'deleted', at });
      }
    }

    const before = Array.from(changed?.ids ?? [], (id) => {
      const row = store.has(id) ? store.indexOf(id) : undefined;
      return row === undefined ? null : { parent: store.parents[row], name: store.names[row] };
    });
    if (deleted !== null) {
      store.applyDeletes(deleted);
    }
    if (changed !== null) {
      store.applyCreates(changed);
      const isNew = new Set(changed.ids.filter((_, i) => before[i] === null));
      changed.ids.forEach((id, i) => {
        const row = store.indexOf(id);
        const old = before[i];
        if (row === undefined || (old === null && isNew.has(store.parents[row] ?? 0))) {
          return;
        }
        const moved =
          old != null && (old.parent !== store.parents[row] || old.name !== store.names[row]);
        if (old !== null && !moved && store.kinds[row] === EntityKind.Dir) {
          return; // a folder's time and size change with everything inside it
        }
        const path = store.pathOf(row);
        // Editors save by writing a new file and renaming it over the old one.
        const replaced = goneNow.has(path);
        const kind = replaced ? 'changed' : old === null ? 'new' : moved ? 'moved' : 'changed';
        found.push({ id, path, kind, at });
      });
    }
    this.record(found);
  }

  clear(): void {
    this.changes = [];
  }

  private record(found: readonly Change[]): void {
    const ids = new Set<number>();
    const paths = new Set<string>();
    const result: Change[] = [];
    for (const change of [...found.toReversed(), ...this.changes]) {
      // Only the latest news about each file, and none about what was in a deleted folder.
      const inDeleted = result.some(
        ({ kind, path }) => kind === 'deleted' && change.path.startsWith(`${path}/`),
      );
      if (
        result.length < this.limit &&
        !ids.has(change.id) &&
        !paths.has(change.path) &&
        !inDeleted
      ) {
        ids.add(change.id);
        paths.add(change.path);
        result.push(change);
      }
    }
    this.changes = result;
  }
}
