import { describe, expect, it } from 'vitest';

import { AclTag } from '../protocol/generated/procpolis/proto/acl-tag.js';
import { FsStore } from './fs-store';
import { finish } from '../layout/work';
import { isSparse, LENSES, LensView, type Lens, MOUNT_LENSES, NONE, recentLens } from './lens';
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
/** A view of all files, sorted at once. */
function sorted(lens: Lens, store: FsStore): LensView {
  const view = new LensView(lens, store);
  finish(view.sort());
  return view;
}
const lensNamed = (label: string) => named(LENSES, label);
const mountLens = (label: string, store: FsStore, mounts: readonly Mount[]) =>
  sorted(named(MOUNT_LENSES, label).create(store, mounts), store);

/** The category each item falls into. */
function classify(label: string, ...items: Item[]): (string | undefined)[] {
  const view = sorted(lensNamed(label), storeWith(...items));
  return items.map((_, i) => view.lens.categories[view.category(i + 1)]);
}

describe('lenses', () => {
  it('sorts every kind of extra right into three groups, the most dangerous first', () => {
    const granted = { permitted: 1n, inheritable: 0n, effective: true, rootUid: 0 };
    const entry = { tag: AclTag.User, permissions: 4, id: 1000 };
    expect(
      classify(
        'Security',
        { ...file(1, 0), mode: 0o104777 }, // setuid wins over writable
        { ...file(2, 0), mode: 0o102755 },
        { ...file(3, 0), capabilities: granted },
        { ...file(4, 0), mode: 0o100666 },
        { ...file(5, 0), mode: 0o120777 }, // a symlink: its target counts
        { ...dir(6, 0), mode: 0o040777 },
        { ...dir(7, 0), mode: 0o041777 },
        { ...file(8, 0), acl: { access: [entry], defaults: [] } },
        { ...dir(9, 0), acl: { access: [], defaults: [entry] } },
        { ...dir(10, 0), mode: 0o042755 },
        { ...file(11, 0), xattrs: ['user.note'] }, // only a detail
        file(12, 0),
      ),
    ).toEqual([
      'runs with extra rights',
      'runs with extra rights',
      'runs with extra rights',
      'anyone may change it',
      undefined,
      'anyone may change it',
      'anyone may change it',
      'extra rights for some users',
      'extra rights for some users',
      'extra rights for some users',
      undefined,
      undefined,
    ]);
  });

  it('sorts files by when they were changed, and again when time has passed', () => {
    const store = storeWith(file(1, 0), file(2, 0), file(3, 0), file(4, 0), file(5, 0), dir(6, 0));
    const now = 1e9;
    [now, now - 7000, now - 2e5, now - 1e6, now + 50, now].forEach((mtime, i) => {
      store.mtimes[i + 1] = mtime;
    });
    let later = 0;
    const view = sorted(
      recentLens(() => (now + later) * 1000),
      store,
    );
    const rows = [1, 2, 3, 4, 5, 6];
    expect(rows.map((row) => view.category(row))).toEqual([0, 1, 2, NONE, 0, NONE]);
    later = 80_000;
    expect(view.update(rows)).toEqual([1, 2, 5]);
    expect(rows.map((row) => view.category(row))).toEqual([1, 2, 2, NONE, 1, NONE]);
  });

  it('calls only regular files sparse, for the inspector', () => {
    const store = storeWith(
      { ...file(1, 0, 4096), allocated: 0 },
      { ...file(2, 0, 100), allocated: 4096 },
      { ...file(3, 0, 5), allocated: 0, target: 'where' }, // a link is stored in the inode
      { ...dir(4, 0), size: 40, allocated: 0 },
    );
    expect([1, 2, 3, 4].map((row) => isSparse(store, row))).toEqual([true, false, false, false]);
  });

  it('knows the filesystem from the root an entity is in', () => {
    const store = storeWith(dir(1, 0, '/usr'), dir(2, 1), file(3, 2), dir(4, 0, '/dev/shm'));
    const mounts = [mount(1, 0, '/', 'overlay'), mount(2, 1, '/dev/shm', 'tmpfs')];
    const view = mountLens('Filesystem', store, mounts);
    expect(view.lens.categories).toEqual(['overlay', 'tmpfs']);
    expect([1, 2, 3, 4].map((row) => view.category(row))).toEqual([0, 0, 0, 1]);
    expect(view.counts).toEqual([3, 1]);
  });
});

describe('LensView', () => {
  it('stays the same as a new one while the store changes', () => {
    const lens = lensNamed('Security');
    const store = storeWith(dir(1, 0), { ...file(2, 1), mode: 0o104755 }, file(3, 1));
    store.takeTouched();
    const view = sorted(lens, store);
    const check = () => {
      const fresh = sorted(lens, store);
      expect(view.counts).toEqual(fresh.counts);
      for (let row = 0; row < store.rowCount; row++) {
        expect(view.category(row)).toBe(fresh.category(row));
      }
    };
    expect(view.counts).toEqual([1, 0, 0]);
    expect(view.matches(0, 10)).toEqual([2]);

    store.applyCreates(columns([{ ...file(3, 1), mode: 0o104755 }, file(2, 1)]));
    expect(view.update(store.takeTouched()).sort()).toEqual([2, 3]);
    check();
    store.applyDeletes(Uint32Array.of(3));
    view.update(store.takeTouched());
    check();
    expect(view.counts).toEqual([0, 0, 0]);

    // More rows than before.
    store.applyCreates(
      columns(Array.from({ length: 2000 }, (_, i) => ({ ...file(i + 10, 1), mode: 0o100666 }))),
    );
    view.update(store.takeTouched());
    check();
    expect(view.matches(1, 5)).toHaveLength(5);
    expect(view.category(99_999)).toBe(NONE);
  });
});

it('sorts many files in portions, and says which are new in a category', () => {
  const items = Array.from({ length: 10_000 }, (_, i) =>
    i === 0 ? dir(1, 0) : { ...file(i + 1, 1), mode: i % 100 === 0 ? 0o104755 : 0o644 },
  );
  const store = storeWith(...items);
  const view = new LensView(lensNamed('Security'), store);
  const work = view.sort();
  let portions = 1;
  let step = work.next();
  while (step.done !== true) {
    portions += 1;
    step = work.next();
  }
  expect(portions).toBeGreaterThan(2);
  expect(view.counts[0]).toBe(99);
  expect(step.value).toEqual(view.matches(0, 1000));
  expect(finish(view.sort())).toEqual([]);
});
