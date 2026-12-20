import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import type { FsColumns } from '../protocol/reader';
import type { Capabilities } from './capabilities';
import type { Program } from './content';
import type { Acl } from './xattrs';

const INITIAL_CAPACITY = 1024;

/** Row 0 stands for the ground below the roots, like ID 0 does in the protocol. */
export const GROUND = 0;

/**
 * The filesystem part of the world model in the browser, as struct-of-arrays typed arrays that
 * mirror the wire columns (ADR 0008). Rows are addressed by index; ids map to indices. The row of
 * a deleted entity has kind Unknown until a new entity takes it over.
 *
 * No DOM and no Three.js here, so the store can move into a Web Worker later.
 */
export class FsStore {
  /** Rows handed out so far, the ground and free ones included. */
  rowCount = 1;
  ids = new Uint32Array(INITIAL_CAPACITY);
  parents = new Uint32Array(INITIAL_CAPACITY);
  kinds = new Uint8Array(INITIAL_CAPACITY);
  sizes = new Float64Array(INITIAL_CAPACITY);
  modes = new Uint32Array(INITIAL_CAPACITY);
  uids = new Uint32Array(INITIAL_CAPACITY);
  gids = new Uint32Array(INITIAL_CAPACITY);
  links = new Uint32Array(INITIAL_CAPACITY);
  mtimes = new Float64Array(INITIAL_CAPACITY);
  allocated = new Float64Array(INITIAL_CAPACITY);
  inodes = new Float64Array(INITIAL_CAPACITY);
  attrs = new Uint16Array(INITIAL_CAPACITY);
  /** SELinux label of each row: an index into labelTexts, 0 for none. */
  labels = new Uint16Array(INITIAL_CAPACITY);
  /** Each label once: 200,000 files share a few hundred. */
  labelTexts: string[] = [''];
  /** Decoded names. Invalid UTF-8 becomes U+FFFD; display them only through sanitize/. */
  names: string[] = [''];
  // By row, and only for rows that have one: most don't.
  /** Where symlinks point. Decoded like names. */
  readonly targets = new Map<number, string>();
  readonly capabilities = new Map<number, Capabilities>();
  readonly acls = new Map<number, Acl>();
  /** Names of the other extended attributes. Decoded like names. */
  readonly xattrs = new Map<number, readonly string[]>();
  /** What files that can be run are: see store/content.ts. */
  readonly programs = new Map<number, Program>();

  private labelIndex = new Map<string, number>();
  private readonly indexById = new Map<number, number>();
  private freeRows: number[] = [];
  private touched: number[] = [];
  private isTouched = new Uint8Array(INITIAL_CAPACITY);
  // fatal: false never throws on invalid UTF-8; Linux names are bytes, not text.
  private readonly decoder = new TextDecoder('utf-8', { fatal: false });

  /** Number of files and directories. */
  get size(): number {
    return this.indexById.size;
  }

  clear(): void {
    this.rowCount = 1;
    this.names = [''];
    this.targets.clear();
    this.capabilities.clear();
    this.acls.clear();
    this.xattrs.clear();
    this.programs.clear();
    this.labelTexts = [''];
    this.labelIndex = new Map();
    this.indexById.clear();
    this.freeRows = [];
    this.takeTouched();
  }

  /** The rows that were added, changed or freed since the last call, each once. */
  takeTouched(): number[] {
    const rows = this.touched;
    for (const row of rows) {
      this.isTouched[row] = 0;
    }
    this.touched = [];
    return rows;
  }

  indexOf(id: number): number | undefined {
    return this.indexById.get(id);
  }

  /** The path of the entity at `index`, root first. Display it only through sanitize/. */
  pathOf(index: number): string {
    const parts: string[] = [];
    let current: number | undefined = index;
    // The length check ends the loop even if a broken stream made two directories each other's
    // parent. Linux paths have at most 4096 bytes, so a real one never gets there.
    while (current !== undefined && parts.length < 4096) {
      parts.push(this.names[current] ?? '');
      current = this.indexById.get(this.parents[current] ?? 0);
    }
    return parts.reverse().join('/');
  }

  /** The ID of the file with this path, or undefined if it isn't in the city. Looks at every name. */
  find(path: string): number | undefined {
    const name = path.slice(path.lastIndexOf('/') + 1);
    for (let row = 1; row < this.rowCount; row++) {
      if (this.names[row] === name && this.pathOf(row) === path) {
        return this.ids[row];
      }
    }
    return undefined;
  }

  /** Applies new and changed entities. An id that exists is overwritten: the last value wins. */
  applyCreates(batch: FsColumns): void {
    this.reserve(this.rowCount + batch.ids.length);
    for (let i = 0; i < batch.ids.length; i++) {
      const id = batch.ids[i] ?? 0;
      if (id === 0) {
        continue; // 0 means "no entity" (it is the parent of a root), never a real id.
      }
      let index = this.indexById.get(id);
      if (index === undefined) {
        index = this.freeRows.pop() ?? this.rowCount++;
        this.indexById.set(id, index);
      }
      this.ids[index] = id;
      this.parents[index] = batch.parents[i] ?? 0;
      this.kinds[index] = batch.kinds[i] ?? 0;
      this.sizes[index] = batch.sizes[i] ?? 0;
      this.modes[index] = batch.modes[i] ?? 0;
      this.uids[index] = batch.uids[i] ?? 0;
      this.gids[index] = batch.gids[i] ?? 0;
      this.links[index] = batch.links[i] ?? 0;
      this.mtimes[index] = batch.mtimes[i] ?? 0;
      this.allocated[index] = batch.allocated[i] ?? 0;
      this.inodes[index] = batch.inodes[i] ?? 0;
      this.attrs[index] = batch.attrs[i] ?? 0;
      this.names[index] = this.textAt(batch.names, batch.nameOffsets, i);
      setOrDelete(this.targets, index, this.textAt(batch.targets, batch.targetOffsets, i));
      setOrDelete(this.capabilities, index, batch.capabilities.get(id));
      setOrDelete(this.acls, index, batch.acls.get(id));
      setOrDelete(this.xattrs, index, batch.xattrs.get(id));
      setOrDelete(this.programs, index, batch.programs.get(id));
      this.labels[index] = this.labelNumber(batch.labelNames[(batch.labels[i] ?? 0) - 1] ?? '');
      this.touch(index);
    }
  }

  /** The SELinux label of a row, or '' if it has none. */
  labelOf(row: number): string {
    return this.labelTexts[this.labels[row] ?? 0] ?? '';
  }

  /** Frees the rows of deleted entities. Unknown ids are ignored. */
  applyDeletes(ids: Uint32Array): void {
    for (const id of ids) {
      const index = this.indexById.get(id);
      if (index === undefined) {
        continue;
      }
      this.indexById.delete(id);
      this.kinds[index] = EntityKind.Unknown;
      this.names[index] = '';
      this.targets.delete(index);
      this.capabilities.delete(index);
      this.acls.delete(index);
      this.xattrs.delete(index);
      this.programs.delete(index);
      this.labels[index] = 0;
      this.freeRows.push(index);
      this.touch(index);
    }
  }

  /** The index of a label in labelTexts, added if it is new. */
  private labelNumber(text: string): number {
    if (text === '') {
      return 0;
    }
    let number = this.labelIndex.get(text);
    if (number === undefined) {
      // shortcut: beyond what a Uint16Array holds, more labels show as none, as in the collector.
      if (this.labelTexts.length > 0xffff) {
        return 0;
      }
      number = this.labelTexts.push(text) - 1;
      this.labelIndex.set(text, number);
    }
    return number;
  }

  private textAt(bytes: Uint8Array, offsets: Uint32Array, i: number): string {
    const start = offsets[i] ?? 0;
    const end = offsets[i + 1] ?? start;
    return start === end ? '' : this.decoder.decode(bytes.subarray(start, end));
  }

  private touch(row: number): void {
    if (this.isTouched[row] === 0) {
      this.isTouched[row] = 1;
      this.touched.push(row);
    }
  }

  private reserve(needed: number): void {
    if (needed <= this.ids.length) {
      return;
    }
    let capacity = this.ids.length;
    while (capacity < needed) {
      capacity *= 2;
    }
    this.ids = grow(this.ids, new Uint32Array(capacity));
    this.parents = grow(this.parents, new Uint32Array(capacity));
    this.kinds = grow(this.kinds, new Uint8Array(capacity));
    this.sizes = grow(this.sizes, new Float64Array(capacity));
    this.modes = grow(this.modes, new Uint32Array(capacity));
    this.labels = grow(this.labels, new Uint16Array(capacity));
    this.uids = grow(this.uids, new Uint32Array(capacity));
    this.gids = grow(this.gids, new Uint32Array(capacity));
    this.links = grow(this.links, new Uint32Array(capacity));
    this.mtimes = grow(this.mtimes, new Float64Array(capacity));
    this.allocated = grow(this.allocated, new Float64Array(capacity));
    this.inodes = grow(this.inodes, new Float64Array(capacity));
    this.attrs = grow(this.attrs, new Uint16Array(capacity));
    this.isTouched = grow(this.isTouched, new Uint8Array(capacity));
  }
}

function setOrDelete<T>(map: Map<number, T>, row: number, value: T | undefined): void {
  if (value === undefined || value === '') {
    map.delete(row);
  } else {
    map.set(row, value);
  }
}

function grow<T extends Uint32Array | Uint16Array | Uint8Array | Float64Array>(from: T, to: T): T {
  to.set(from);
  return to;
}
