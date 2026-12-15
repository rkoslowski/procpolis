import { describe, expect, it } from 'vitest';

import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { FsAttrs } from '../protocol/generated/procpolis/proto/fs-attrs.js';
import type { FsColumns } from '../protocol/reader';
import { FsStore } from './fs-store';

function batch(
  entities: { id: number; parent: number; size: number; name: number[] }[],
): FsColumns {
  const nameOffsets = [0];
  const names: number[] = [];
  for (const e of entities) {
    names.push(...e.name);
    nameOffsets.push(names.length);
  }
  return {
    ids: Uint32Array.from(entities.map((e) => e.id)),
    parents: Uint32Array.from(entities.map((e) => e.parent)),
    kinds: Uint8Array.from(entities.map(() => EntityKind.File)),
    sizes: Float64Array.from(entities.map((e) => e.size)),
    modes: Uint32Array.from(entities.map(() => 0o100644)),
    nameOffsets: Uint32Array.from(nameOffsets),
    names: Uint8Array.from(names),
    uids: Uint32Array.from(entities.map(() => 1000)),
    gids: Uint32Array.from(entities.map(() => 1000)),
    links: Uint32Array.from(entities.map(() => 1)),
    mtimes: Float64Array.from(entities.map(() => 1.5)),
    allocated: Float64Array.from(entities.map((e) => e.size)),
    inodes: Float64Array.from(entities.map((e) => e.id)),
    attrs: Uint16Array.from(entities.map(() => FsAttrs.MountPoint)),
  };
}

const utf8 = (text: string) => [...new TextEncoder().encode(text)];

describe('FsStore', () => {
  it('applies creates and finds entities by id', () => {
    const store = new FsStore();
    store.applyCreates(batch([{ id: 5, parent: 0, size: 10, name: utf8('a') }]));
    expect(store.count).toBe(1);
    expect(store.indexOf(5)).toBe(0);
    expect(store.names[0]).toBe('a');
  });

  it('lets the last value win for an id that exists', () => {
    const store = new FsStore();
    store.applyCreates(batch([{ id: 5, parent: 0, size: 10, name: utf8('old') }]));
    store.applyCreates(batch([{ id: 5, parent: 0, size: 20, name: utf8('new') }]));
    expect(store.count).toBe(1);
    expect(store.sizes[0]).toBe(20);
    expect(store.names[0]).toBe('new');
  });

  it('builds paths from the root down, even if parents form a loop', () => {
    const store = new FsStore();
    store.applyCreates(
      batch([
        { id: 1, parent: 0, size: 0, name: utf8('/usr') },
        { id: 2, parent: 1, size: 0, name: utf8('bin') },
        { id: 3, parent: 2, size: 0, name: utf8('ls') },
        { id: 8, parent: 9, size: 0, name: utf8('x') },
        { id: 9, parent: 8, size: 0, name: utf8('y') },
      ]),
    );
    expect(store.pathOf(2)).toBe('/usr/bin/ls');
    expect(store.pathOf(3)).toContain('x/y');
  });

  it('keeps the metadata columns', () => {
    const store = new FsStore();
    store.applyCreates(batch([{ id: 5, parent: 0, size: 10, name: utf8('a') }]));
    expect([store.uids[0], store.links[0], store.mtimes[0], store.attrs[0]]).toEqual([
      1000,
      1,
      1.5,
      FsAttrs.MountPoint,
    ]);
  });

  it('ignores id 0, which means "no entity"', () => {
    const store = new FsStore();
    store.applyCreates(batch([{ id: 0, parent: 0, size: 1, name: utf8('x') }]));
    expect(store.count).toBe(0);
  });

  it('decodes invalid UTF-8 without throwing', () => {
    const store = new FsStore();
    store.applyCreates(batch([{ id: 1, parent: 0, size: 1, name: [0x66, 0xff, 0x6f] }]));
    expect(store.names[0]).toBe('f�o');
  });

  it('grows past its initial capacity and clears', () => {
    const store = new FsStore();
    const many = Array.from({ length: 5000 }, (_, i) => ({
      id: i + 1,
      parent: 0,
      size: i,
      name: utf8(`f${String(i)}`),
    }));
    store.applyCreates(batch(many));
    expect(store.count).toBe(5000);
    expect(store.sizes[4999]).toBe(4999);
    expect(store.names[4999]).toBe('f4999');

    store.clear();
    expect(store.count).toBe(0);
    expect(store.indexOf(1)).toBeUndefined();
  });
});
