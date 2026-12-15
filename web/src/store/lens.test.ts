import { describe, expect, it } from 'vitest';

import { FsStore } from './fs-store';
import { filesystemLens, LENSES, LensView, NONE } from './lens';
import type { Mount } from './mounts';
import { columns, dir, file, type Item } from './testing';

function storeWith(...items: Item[]): FsStore {
  const store = new FsStore();
  store.applyCreates(columns(items));
  return store;
}

const lensNamed = (label: string) => {
  const lens = LENSES.find((l) => l.label === label);
  if (lens === undefined) {
    throw new Error(`no lens ${label}`);
  }
  return lens;
};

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

  it('knows the filesystem from the root an entity is in', () => {
    const mount = (id: number, point: string, fsType: string): Mount => ({
      id,
      parent: 0,
      point,
      root: '/',
      fsType,
      source: '',
      options: '',
      readOnly: false,
    });
    const store = storeWith(dir(1, 0, '/usr'), dir(2, 1), file(3, 2), dir(4, 0, '/dev/shm'));
    const mounts = [mount(1, '/', 'overlay'), mount(2, '/dev/shm', 'tmpfs')];
    const view = new LensView(filesystemLens(store, mounts), store);
    expect(view.lens.categories).toEqual(['overlay', 'tmpfs']);
    expect([1, 2, 3, 4].map((row) => view.category(row))).toEqual([0, 0, 0, 1]);
    expect(view.counts).toEqual([3, 1]);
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
