import { describe, expect, it } from 'vitest';

import { AclTag } from '../protocol/generated/procpolis/proto/acl-tag.js';
import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { FsAttrs } from '../protocol/generated/procpolis/proto/fs-attrs.js';
import { FsStore } from './fs-store';
import { columns, dir, file } from './testing';

describe('FsStore', () => {
  it('applies creates and finds entities by id', () => {
    const store = new FsStore();
    store.applyCreates(columns([file(5, 0, 10, 'a')]));
    expect(store.size).toBe(1);
    expect(store.indexOf(5)).toBe(1); // row 0 is the ground
    expect(store.names[1]).toBe('a');
  });

  it('lets the last value win for an id that exists', () => {
    const store = new FsStore();
    store.applyCreates(columns([file(5, 0, 10, 'old')]));
    store.applyCreates(columns([file(5, 0, 20, 'new')]));
    expect(store.size).toBe(1);
    expect(store.sizes[1]).toBe(20);
    expect(store.names[1]).toBe('new');
  });

  it('gives the row of a deleted entity to the next new one', () => {
    const store = new FsStore();
    store.applyCreates(columns([file(1, 0), file(2, 0), file(3, 0)]));
    store.applyDeletes(Uint32Array.of(2, 99));
    expect(store.size).toBe(2);
    expect(store.indexOf(2)).toBeUndefined();
    expect(store.kinds[2]).toBe(EntityKind.Unknown);

    store.applyCreates(columns([file(4, 0)]));
    expect(store.indexOf(4)).toBe(2);
    expect(store.rowCount).toBe(4);
  });

  it('reports each changed row once', () => {
    const store = new FsStore();
    store.applyCreates(columns([file(1, 0), file(2, 0)]));
    expect(store.takeTouched()).toEqual([1, 2]);
    expect(store.takeTouched()).toEqual([]);
    store.applyCreates(columns([file(2, 0, 5), file(2, 0, 6)]));
    store.applyDeletes(Uint32Array.of(2));
    expect(store.takeTouched()).toEqual([2]);
  });

  it('builds paths from the root down, even if parents form a loop', () => {
    const store = new FsStore();
    store.applyCreates(
      columns([
        dir(1, 0, '/usr'),
        dir(2, 1, 'bin'),
        file(3, 2, 0, 'ls'),
        dir(8, 9, 'x'),
        dir(9, 8, 'y'),
      ]),
    );
    expect(store.pathOf(3)).toBe('/usr/bin/ls');
    expect(store.pathOf(4)).toContain('x/y');
  });

  it('keeps the metadata columns', () => {
    const store = new FsStore();
    store.applyCreates(columns([file(5, 0)]));
    expect([store.uids[1], store.links[1], store.mtimes[1], store.attrs[1]]).toEqual([
      1000,
      1,
      1.5,
      FsAttrs.MountPoint,
    ]);
  });

  it('touches only what is different after a jump to another time', () => {
    const store = new FsStore();
    const script = {
      ...file(3, 1, 10, 'run'),
      program: { kind: 1, interpreter: 'sh', hardening: 0 },
      capabilities: { permitted: 1n, inheritable: 0n, effective: true, rootUid: 0 },
    };
    const first = [dir(1, 0), file(2, 1, 10), script];
    store.applyCreates(columns([...first, file(4, 1)]));
    const rows = [1, 2, 3, 4].map((id) => store.indexOf(id));
    store.takeTouched();

    store.beginJump();
    expect([store.has(2), store.size]).toEqual([false, 4]);
    store.applyCreates(columns([dir(1, 0), file(2, 1, 99), script, file(5, 1)]));
    expect([store.has(2), store.has(4)]).toEqual([true, false]);
    store.endJump();
    expect([1, 2, 3].map((id) => store.indexOf(id))).toEqual(rows.slice(0, 3));
    expect(store.indexOf(4)).toBeUndefined();
    expect(store.sizes[rows[1] ?? 0]).toBe(99);
    expect(new Set(store.takeTouched())).toEqual(
      new Set([rows[1], rows[3], store.indexOf(5)]), // not the folder, nor the program
    );
    store.applyCreates(columns([file(2, 1, 99)])); // from here on as always
    expect(store.takeTouched()).toEqual([rows[1]]);
  });

  it('keeps whoever is to stay, although the other time does not have them', () => {
    const store = new FsStore();
    store.applyCreates(columns([dir(1, 0), dir(2, 1), file(3, 2)]));
    const row = store.indexOf(2);
    store.beginJump();
    store.applyCreates(columns([dir(1, 0)]));
    store.endJump(new Set([2]));
    expect([store.has(2), store.indexOf(2), store.has(3)]).toEqual([true, row, false]);
  });

  it('forgets a jump when everything starts over', () => {
    const store = new FsStore();
    store.applyCreates(columns([file(1, 0)]));
    store.beginJump();
    store.clear();
    store.applyCreates(columns([file(1, 0)]));
    store.endJump();
    expect(store.size).toBe(1);
  });

  it('ignores id 0, which means "no entity"', () => {
    const store = new FsStore();
    store.applyCreates(columns([file(0, 0)]));
    store.applyDeletes(Uint32Array.of(0));
    expect(store.size).toBe(0);
    expect(store.takeTouched()).toEqual([]);
  });

  it('decodes invalid UTF-8 without throwing', () => {
    const store = new FsStore();
    store.applyCreates(columns([file(1, 0, 1, [0x66, 0xff, 0x6f])]));
    expect(store.names[1]).toBe('f\uFFFDo');
  });

  it('grows past its initial capacity and clears', () => {
    const store = new FsStore();
    store.applyCreates(columns(Array.from({ length: 5000 }, (_, i) => file(i + 1, 0, i))));
    expect(store.size).toBe(5000);
    expect(store.sizes[5000]).toBe(4999);
    expect(store.names[5000]).toBe('f5000');
    expect(store.takeTouched()).toHaveLength(5000);

    store.clear();
    expect(store.size).toBe(0);
    expect(store.indexOf(1)).toBeUndefined();
    expect(store.rowCount).toBe(1);
  });

  it('forgets link targets and capabilities that are gone', () => {
    const store = new FsStore();
    const capabilities = { permitted: 1n, inheritable: 0n, effective: true, rootUid: 0 };
    const link = { ...file(1, 0), target: '../x' };
    const tool = { ...file(2, 0), capabilities };
    store.applyCreates(columns([link, tool, file(3, 0)]));
    expect([...store.targets]).toEqual([[1, '../x']]);
    expect([...store.capabilities]).toEqual([[2, capabilities]]);

    store.applyCreates(columns([file(1, 0), file(2, 0)])); // the same inodes, without either
    expect(store.targets.size + store.capabilities.size).toBe(0);

    store.applyCreates(columns([link, tool]));
    store.applyDeletes(Uint32Array.of(1, 2));
    expect(store.targets.size + store.capabilities.size).toBe(0); // their rows get new owners
  });

  it('keeps each label once, and forgets labels, ACLs and attributes that are gone', () => {
    const store = new FsStore();
    const bin = 'system_u:object_r:bin_t:s0';
    const acl = { access: [{ tag: AclTag.Mask, permissions: 4, id: 0 }], defaults: [] };
    store.applyCreates(
      columns([
        { ...file(1, 0), label: bin, acl },
        { ...file(2, 0), label: bin, xattrs: ['user.a'] },
        file(3, 0),
      ]),
    );
    expect([1, 2, 3].map((id) => store.labelOf(store.indexOf(id) ?? 0))).toEqual([bin, bin, '']);
    expect(store.labelTexts).toEqual(['', bin]);
    expect(store.acls.size + store.xattrs.size).toBe(2);

    store.applyCreates(columns([file(1, 0)])); // the same inode, relabeled to none
    expect(store.labelOf(store.indexOf(1) ?? 0)).toBe('');
    store.applyDeletes(Uint32Array.of(2));
    expect(store.acls.size + store.xattrs.size).toBe(0);
    expect(store.labels[2]).toBe(0);
  });
});
