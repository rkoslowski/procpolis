import { describe, expect, it } from 'vitest';

import { mountAt, mountTree, samePlaces } from './mounts';
import { mount } from './testing';

describe('samePlaces', () => {
  const table = [mount(1, 0, '/'), mount(2, 1, '/var')];

  it('ignores free space, but no other mount', () => {
    expect(samePlaces(table, [mount(1, 0, '/'), { ...mount(2, 1, '/var'), free: 5 }])).toBe(true);
    expect(samePlaces(table, [mount(1, 0, '/')])).toBe(false);
    expect(samePlaces(table, [...table, mount(3, 1, '/tmp')])).toBe(false);
    expect(samePlaces(table, [mount(1, 0, '/'), mount(2, 1, '/tmp')])).toBe(false);
    expect(
      samePlaces(table, [mount(1, 0, '/'), { ...mount(2, 1, '/var'), fsReadOnly: true }]),
    ).toBe(false);
    expect(samePlaces(table, [mount(1, 0, '/'), mount(2, 1, '/var', 'tmpfs')])).toBe(false);
  });
});

describe('mountAt', () => {
  const mounts = [mount(1, 0, '/'), mount(2, 1, '/var'), mount(3, 2, '/var/home')];

  it('finds the innermost mount', () => {
    expect(mountAt(mounts, '/var/home/me')?.id).toBe(3);
    expect(mountAt(mounts, '/var/home')?.id).toBe(3);
    expect(mountAt(mounts, '/usr')?.id).toBe(1);
    expect(mountAt([], '/usr')).toBeUndefined();
  });

  it('compares whole names', () => {
    expect(mountAt(mounts, '/variable')?.id).toBe(1);
  });

  it('prefers the mount that hides another one', () => {
    expect(mountAt([...mounts, mount(9, 2, '/var')], '/var/lib')?.id).toBe(9);
  });
});

describe('mountTree', () => {
  it('lists each mount before those that stand on it', () => {
    const tree = mountTree([
      mount(4, 2, '/b/z'),
      mount(3, 2, '/b/a'),
      mount(2, 1, '/b'),
      mount(5, 1, '/a'),
      mount(1, 99, '/'),
    ]);
    expect(tree.map(({ mount: { point }, depth }) => [point, depth])).toEqual([
      ['/', 0],
      ['/a', 1],
      ['/b', 1],
      ['/b/a', 2],
      ['/b/z', 2],
    ]);
  });

  it('survives mounts that stand on themselves or on each other', () => {
    expect(mountTree([mount(1, 1, '/')])).toHaveLength(1);
    expect(mountTree([mount(1, 2, '/a'), mount(2, 1, '/b')])).toEqual([]);
  });
});
