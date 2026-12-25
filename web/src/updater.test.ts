import { describe, expect, it } from 'vitest';

import type { CityLayout } from './layout/districts';
import type { Work } from './layout/work';
import type { Drawn } from './scene/city';
import { FsStore } from './store/fs-store';
import { columns, dir, file } from './store/testing';
import { Updater } from './updater';

/** A city without pictures, which notes what it is told. Preparing it takes a few pauses. */
class Stub {
  readonly calls: string[] = [];

  *prepare(layout: CityLayout): Work<Drawn> {
    for (let i = 0; i < 5; i++) {
      const end = performance.now() + 30; // longer than any slice
      while (performance.now() < end);
      yield;
    }
    return { layout } as Drawn;
  }

  moveIn(): void {
    this.calls.push('new');
  }

  remember(): void {
    this.calls.push('remembered');
  }

  update(): void {
    this.calls.push('changed');
  }
}

function start() {
  const store = new FsStore();
  store.applyCreates(columns([dir(1, 0, '/home/me'), dir(2, 1), file(10, 2), file(11, 2)]));
  const city = new Stub();
  const updater = new Updater(store, city);
  /** Steps until there is news. Returns how many pictures that took. */
  const wait = (): number => {
    for (let pictures = 1; pictures < 100; pictures++) {
      if (updater.step(1e9 * pictures) !== null) {
        return pictures;
      }
    }
    return Infinity;
  };
  return { store, city, updater, wait };
}

describe('Updater', () => {
  it('makes the first city in several pieces, and changes it at once afterwards', () => {
    const { store, city, updater, wait } = start();
    expect(updater.layout.side).toBe(0);
    expect(wait()).toBeGreaterThan(3);
    expect(updater.layout.side).toBeGreaterThan(0);
    store.applyCreates(columns([file(12, 2)]));
    expect(updater.step(1e12)).toEqual({ rows: [store.indexOf(12)], isFirst: false });
    expect(city.calls).toEqual(['new', 'remembered', 'changed']);
    expect(updater.step(1e13)).toBeNull();
  });

  it('shows the old city while a new one is made, and what changed meanwhile right after it', () => {
    const { store, city, updater, wait } = start();
    wait();
    const old = updater.layout;
    updater.tidy();
    expect(updater.step(1e12)).toBeNull();
    store.applyCreates(columns([file(12, 2)]));
    expect(updater.layout).toBe(old);
    expect(wait()).toBeLessThan(Infinity);
    expect(updater.layout).not.toBe(old);
    expect(updater.step(1e12)?.rows).toEqual([store.indexOf(12)]);
    expect(city.calls).toEqual(['new', 'new', 'remembered', 'changed']);
  });

  it('leaves every house where it is when a recording jumps back and forth', () => {
    const store = new FsStore();
    const before = [
      dir(1, 0, '/home/me'),
      ...Array.from({ length: 60 }, (_, i) => dir(10 + i, 1)),
      ...Array.from({ length: 3000 }, (_, i) => file(100 + i, 10 + (i % 60), 1000 * (i % 90))),
    ];
    const built = Array.from({ length: 200 }, (_, i) => file(5000 + i, 12));
    store.applyCreates(columns(before));
    const updater = new Updater(store, new Stub());
    const settle = (now: number): void => {
      for (let i = 0; i < 100; i++) updater.step(now + i * 1e6);
    };
    settle(1e9);
    store.applyCreates(columns(built));
    settle(2e9);
    const places = (): Map<number, readonly unknown[]> => {
      const { layout } = updater;
      return new Map(
        before.map(({ id }) => {
          const row = store.indexOf(id) ?? 0;
          return [id, [layout.x[row], layout.z[row], layout.start[row]]];
        }),
      );
    };
    const old = places();
    const { layout } = updater;
    for (const [n, state] of [before, [...before, ...built], before].entries()) {
      store.beginJump();
      store.applyCreates(columns(state));
      store.endJump();
      settle((3 + n) * 1e9);
      expect(updater.layout).toBe(layout);
      expect(store.size).toBe(state.length);
      const files = [...places()].filter(([id]) => id >= 100);
      expect(files.filter(([id, place]) => String(place) !== String(old.get(id)))).toEqual([]);
    }
  });

  it('drops an unfinished city when the store starts over', () => {
    const { store, city, updater, wait } = start();
    updater.step(0);
    store.clear();
    updater.reset();
    store.applyCreates(columns([dir(5, 0, '/home/me'), file(6, 5)]));
    expect(wait()).toBeLessThan(Infinity);
    expect(city.calls).toEqual(['new']);
    expect(updater.layout.entries[store.indexOf(5) ?? 0]).toBe(1);
  });
});
