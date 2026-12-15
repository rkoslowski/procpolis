import type { FsColumns } from '../protocol/reader';

const INITIAL_CAPACITY = 1024;

/**
 * The filesystem part of the world model in the browser, as struct-of-arrays typed arrays that
 * mirror the wire columns (ADR 0008). Rows are addressed by index; ids map to indices.
 *
 * No DOM and no Three.js here, so the store can move into a Web Worker later.
 */
export class FsStore {
  count = 0;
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
  /** Decoded names. Invalid UTF-8 becomes U+FFFD; display them only through sanitize/. */
  names: string[] = [];

  private readonly indexById = new Map<number, number>();
  // fatal: false never throws on invalid UTF-8; Linux names are bytes, not text.
  private readonly decoder = new TextDecoder('utf-8', { fatal: false });

  clear(): void {
    this.count = 0;
    this.names = [];
    this.indexById.clear();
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

  /** Applies a batch of creates. An id that already exists is overwritten: the last value wins. */
  applyCreates(batch: FsColumns): void {
    this.reserve(this.count + batch.ids.length);
    for (let i = 0; i < batch.ids.length; i++) {
      const id = batch.ids[i] ?? 0;
      if (id === 0) {
        continue; // 0 means "no entity" (it is the parent of a root), never a real id.
      }
      let index = this.indexById.get(id);
      if (index === undefined) {
        index = this.count++;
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
      const start = batch.nameOffsets[i] ?? 0;
      const end = batch.nameOffsets[i + 1] ?? start;
      this.names[index] = this.decoder.decode(batch.names.subarray(start, end));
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
    this.uids = grow(this.uids, new Uint32Array(capacity));
    this.gids = grow(this.gids, new Uint32Array(capacity));
    this.links = grow(this.links, new Uint32Array(capacity));
    this.mtimes = grow(this.mtimes, new Float64Array(capacity));
    this.allocated = grow(this.allocated, new Float64Array(capacity));
    this.inodes = grow(this.inodes, new Float64Array(capacity));
    this.attrs = grow(this.attrs, new Uint16Array(capacity));
  }
}

function grow<T extends Uint32Array | Uint16Array | Uint8Array | Float64Array>(from: T, to: T): T {
  to.set(from);
  return to;
}
