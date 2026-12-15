import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { FsAttrs } from '../protocol/generated/procpolis/proto/fs-attrs.js';
import type { FsColumns } from '../protocol/reader';

// Helpers for tests: entities written as objects, turned into the columns a frame carries.

export interface Item {
  readonly id: number;
  readonly parent: number;
  readonly kind: EntityKind;
  readonly size: number;
  /** Text, or raw bytes for names that aren't UTF-8. */
  readonly name: string | readonly number[];
  readonly mode?: number;
  readonly links?: number;
}

export const dir = (id: number, parent: number, name: Item['name'] = `d${String(id)}`): Item => ({
  id,
  parent,
  kind: EntityKind.Dir,
  size: 0,
  name,
});

export const file = (
  id: number,
  parent: number,
  size = 1024,
  name: Item['name'] = `f${String(id)}`,
): Item => ({ id, parent, kind: EntityKind.File, size, name });

export function columns(items: readonly Item[]): FsColumns {
  const nameOffsets = [0];
  const names: number[] = [];
  for (const { name } of items) {
    names.push(...(typeof name === 'string' ? new TextEncoder().encode(name) : name));
    nameOffsets.push(names.length);
  }
  return {
    ids: Uint32Array.from(items.map((e) => e.id)),
    parents: Uint32Array.from(items.map((e) => e.parent)),
    kinds: Uint8Array.from(items.map((e) => e.kind)),
    sizes: Float64Array.from(items.map((e) => e.size)),
    modes: Uint32Array.from(
      items.map((e) => e.mode ?? (e.kind === EntityKind.Dir ? 0o040755 : 0o100644)),
    ),
    nameOffsets: Uint32Array.from(nameOffsets),
    names: Uint8Array.from(names),
    uids: Uint32Array.from(items.map(() => 1000)),
    gids: Uint32Array.from(items.map(() => 1000)),
    links: Uint32Array.from(items.map((e) => e.links ?? 1)),
    mtimes: Float64Array.from(items.map(() => 1.5)),
    allocated: Float64Array.from(items.map((e) => e.size)),
    inodes: Float64Array.from(items.map((e) => e.id)),
    attrs: Uint16Array.from(items.map(() => FsAttrs.MountPoint)),
  };
}
