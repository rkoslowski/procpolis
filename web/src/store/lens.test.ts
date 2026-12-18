import { describe, expect, it } from 'vitest';

import { AclTag } from '../protocol/generated/procpolis/proto/acl-tag.js';
import { FsAttrs } from '../protocol/generated/procpolis/proto/fs-attrs.js';
import { FsStore } from './fs-store';
import { LENSES, LensView, MOUNT_LENSES, NONE } from './lens';
import type { Mount } from './mounts';
import { columns, dir, file, mount, type Item } from './testing';

function storeWith(...items: Item[]): FsStore {
  const store = new FsStore();
  store.applyCreates(columns(items));
  return store;
}

function named<T extends { label: string }>(lenses: readonly T[], label: string): T {
  const lens = lenses.find((l) => l.label === label);
  if (lens === undefined) {
    throw new Error(`no lens ${label}`);
  }
  return lens;
}
const lensNamed = (label: string) => named(LENSES, label);
const mountLens = (label: string, store: FsStore, mounts: readonly Mount[]) =>
  new LensView(named(MOUNT_LENSES, label).create(store, mounts), store);

/** The category each item falls into. */
function classify(label: string, ...items: Item[]): (string | undefined)[] {
  const view = new LensView(lensNamed(label), storeWith(...items));
  return items.map((_, i) => view.lens.categories[view.category(i + 1)]);
}

describe('lenses', () => {
  it('tells setuid, setgid and sticky apart', () => {
    expect(
      classify(
        'setuid, setgid, sticky',
        { ...file(1, 0), mode: 0o104755 },
        { ...file(2, 0), mode: 0o102755 },
        { ...dir(3, 0), mode: 0o042755 },
        { ...dir(4, 0), mode: 0o041777 },
        file(5, 0),
      ),
    ).toEqual(['setuid file', 'setgid file', 'setgid folder', 'sticky folder', undefined]);
  });

  it('finds what everyone can write to, except symlinks', () => {
    expect(
      classify(
        'World-writable',
        { ...file(1, 0), mode: 0o100666 },
        { ...file(2, 0), mode: 0o120777 },
        { ...dir(3, 0), mode: 0o040777 },
        { ...dir(4, 0), mode: 0o041777 },
      ),
    ).toEqual(['file', undefined, 'folder', 'sticky folder (only owners delete)']);
  });

  it('counts hard links of files, not of folders', () => {
    expect(
      classify('Hard links', { ...file(1, 0), links: 2 }, { ...dir(2, 0), links: 5 }, file(3, 0)),
    ).toEqual(['file with several names', undefined, undefined]);
  });

  it('tells working links from broken ones', () => {
    const working = { ...file(1, 0), target: 'x' };
    const broken = { ...file(2, 0), target: 'x', attrs: FsAttrs.BrokenLink };
    expect(classify('Symbolic links', working, broken, file(3, 0))).toEqual([
      'link',
      'broken link',
      undefined,
    ]);
  });

  it('finds programs with capabilities', () => {
    const granted = { permitted: 1n, inheritable: 0n, effective: true, rootUid: 0 };
    expect(
      classify(
        'File capabilities',
        { ...file(1, 0), capabilities: granted },
        { ...file(2, 0), capabilities: { ...granted, rootUid: 1000 } },
        file(3, 0),
      ),
    ).toEqual(['program with extra rights', 'only inside a container', undefined]);
  });

  it('finds labels that matter for SELinux', () => {
    expect(
      classify(
        'SELinux file labels',
        { ...file(1, 0), label: 'system_u:object_r:default_t:s0' },
        { ...file(2, 0), label: 'system_u:object_r:sshd_exec_t:s0' },
        { ...file(3, 0), label: 'system_u:object_r:container_file_t:s0:c1,c2' },
        { ...file(4, 0), label: 'system_u:object_r:bin_t:s0' },
        file(5, 0),
      ),
    ).toEqual([
      'no rule in the policy',
      'starts a confined program',
      'container content',
      undefined,
      undefined,
    ]);
  });

  it('finds ACLs and other attributes', () => {
    const entry = { tag: AclTag.User, permissions: 4, id: 1000 };
    expect(
      classify(
        'ACLs and extended attributes',
        { ...file(1, 0), acl: { access: [entry], defaults: [] } },
        { ...dir(2, 0), acl: { access: [], defaults: [entry] } },
        { ...file(3, 0), xattrs: ['user.note'] },
        file(4, 0),
      ),
    ).toEqual([
      'extra rights (ACL)',
      'folder that hands rights down',
      'other attributes',
      undefined,
    ]);
  });

  it('finds what chattr protects', () => {
    const store = storeWith(
      dir(1, 0, '/usr'),
      { ...file(2, 1), attrs: FsAttrs.Immutable },
      { ...dir(3, 0, '/srv'), attrs: FsAttrs.Immutable | FsAttrs.MountPoint },
      { ...file(4, 3), attrs: FsAttrs.AppendOnly },
      file(5, 3),
    );
    const mounts = [
      { ...mount(1, 0, '/'), readOnly: true }, // only a view, so someone did lock /srv
      { ...mount(2, 1, '/usr'), readOnly: true, fsReadOnly: true },
    ];
    const view = mountLens('Immutable, append-only', store, mounts);
    expect([1, 2, 3, 4, 5].map((row) => view.category(row))).toEqual([NONE, 2, 0, 1, NONE]);
  });

  it('calls only regular files sparse', () => {
    expect(
      classify(
        'Sparse files',
        { ...file(1, 0, 4096), allocated: 0 },
        { ...file(2, 0, 100), allocated: 4096 },
        { ...file(3, 0, 5), allocated: 0, target: 'where' }, // a link is stored in the inode
        { ...dir(4, 0), size: 40, allocated: 0 },
      ),
    ).toEqual(['file with holes', undefined, undefined, undefined]);
  });

  it('finds hidden files and folders by name', () => {
    expect(
      classify('Hidden files', file(1, 0, 1, '.bashrc'), dir(2, 0, '.git'), file(3, 2, 1, 'a.b')),
    ).toEqual(['hidden file', 'hidden folder', undefined]);
  });

  it('knows the filesystem from the root an entity is in', () => {
    const store = storeWith(dir(1, 0, '/usr'), dir(2, 1), file(3, 2), dir(4, 0, '/dev/shm'));
    const mounts = [mount(1, 0, '/', 'overlay'), mount(2, 1, '/dev/shm', 'tmpfs')];
    const view = mountLens('Filesystem', store, mounts);
    expect(view.lens.categories).toEqual(['overlay', 'tmpfs']);
    expect([1, 2, 3, 4].map((row) => view.category(row))).toEqual([0, 0, 0, 1]);
    expect(view.counts).toEqual([3, 1]);
  });

  it('finds what is only in memory, and shared memory in it', () => {
    const store = storeWith(
      dir(1, 0, '/usr'),
      dir(2, 0, '/dev/shm'),
      file(3, 2, 1, 'sem.lock'),
      file(4, 2, 1, 'pulse'),
      dir(5, 0, '/run'),
      file(6, 5, 1, 'sem.other'),
    );
    const mounts = [
      mount(1, 0, '/', 'overlay'),
      mount(2, 1, '/dev/shm', 'tmpfs'),
      mount(3, 1, '/run', 'tmpfs'),
    ];
    const view = mountLens('In memory only', store, mounts);
    expect([1, 2, 3, 4, 5, 6].map((row) => view.category(row))).toEqual([NONE, 2, 1, 0, 2, 2]);
  });
});

describe('LensView', () => {
  it('stays the same as a new one while the store changes', () => {
    const lens = lensNamed('setuid, setgid, sticky');
    const store = storeWith(dir(1, 0), { ...file(2, 1), mode: 0o104755 }, file(3, 1));
    store.takeTouched();
    const view = new LensView(lens, store);
    const check = () => {
      const fresh = new LensView(lens, store);
      expect(view.counts).toEqual(fresh.counts);
      for (let row = 0; row < store.rowCount; row++) {
        expect(view.category(row)).toBe(fresh.category(row));
      }
    };
    expect(view.counts).toEqual([1, 0, 0, 0]);
    expect(view.matches(0, 10)).toEqual([2]);

    store.applyCreates(columns([{ ...file(3, 1), mode: 0o104755 }, file(2, 1)]));
    expect(view.update(store.takeTouched()).sort()).toEqual([2, 3]);
    check();
    store.applyDeletes(Uint32Array.of(3));
    view.update(store.takeTouched());
    check();
    expect(view.counts).toEqual([0, 0, 0, 0]);

    // More rows than before.
    store.applyCreates(
      columns(Array.from({ length: 2000 }, (_, i) => ({ ...file(i + 10, 1), mode: 0o102755 }))),
    );
    view.update(store.takeTouched());
    check();
    expect(view.matches(1, 5)).toHaveLength(5);
    expect(view.category(99_999)).toBe(NONE);
  });
});
