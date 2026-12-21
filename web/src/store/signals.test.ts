import { expect, it } from 'vitest';

import { AccessStore } from './accesses';
import { SignalCause, SignalStore } from './signals';
import { signal } from './testing';

it('keeps the last signals of each process that is there', () => {
  const store = new SignalStore();
  for (let number = 1; number <= 7; number++) {
    store.apply([signal({ process: 1, number })], number);
  }
  store.apply([signal({ process: 2 }), signal({ process: 0 })], 8);
  expect(store.of(1).map(({ number }) => number)).toEqual([7, 6, 5, 4, 3]);
  expect(store.of(1)[0]?.at).toBe(7);
  store.forget(Uint32Array.of(1));
  expect(store.of(1)).toEqual([]);
  expect(store.of(2)).toHaveLength(1);
  expect(store.of(0)).toEqual([]); // nobody in particular
});

it('remembers whom the kernel ended because memory ran out, even when they are gone', () => {
  const store = new SignalStore();
  const cause = SignalCause.OutOfMemory;
  store.apply([signal({ process: 1, program: 7 }), signal({ process: 1, program: 7, cause })], 1);
  store.forget(Uint32Array.of(1));
  expect(store.victims).toHaveLength(1);
  expect(store.victimsOf(7)).toHaveLength(1);
  expect(store.victimsOf(8)).toEqual([]);
});

it('knows which files are used right now', () => {
  const store = new AccessStore();
  const read = { file: 7, process: 1, written: false };
  const written = { file: 7, process: 2, written: true };
  store.apply([read, written], 1);
  store.apply([read], 3); // it goes on
  expect(store.ofFile(7, 3)).toEqual([
    expect.objectContaining(written),
    expect.objectContaining(read),
  ]);
  expect(store.ofProcess(1, 3)).toHaveLength(1);
  expect(store.ofFile(7, 4)).toEqual([expect.objectContaining(read)]);
  expect(store.ofFile(7, 9)).toEqual([]);
  store.apply([], 9);
  expect(store.ofFile(7, 3)).toEqual([]); // forgotten
});
