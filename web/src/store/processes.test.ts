import { expect, it } from 'vitest';

import { ProcessStore } from './processes';
import { pass, process } from './testing';

it('computes how busy a process is from two looks at it', () => {
  const store = new ProcessStore();
  store.apply([process(1), process(2)], pass(10, { 1: { user: 5 }, 2: { user: 7 } }), null);
  expect(store.load(1)).toBeNull(); // a sum alone says nothing
  store.apply([], pass(10.5, { 1: { user: 5.2, system: 0.3 } }), null);
  expect(store.load(1)).toBeCloseTo(1);
  expect(store.load(2)).toBe(0); // it isn't in the pass, so it used nothing
  expect(store.usage(2)?.user).toBe(7);
});

it('lets the load of a process fade when it rests', () => {
  const store = new ProcessStore();
  store.apply([process(1)], pass(1, { 1: {} }), null);
  store.apply([], pass(2, { 1: { user: 1 } }), null);
  store.apply([], pass(3, {}), null);
  expect(store.load(1)).toBeCloseTo(0.5);
  for (let second = 4; second < 20; second++) {
    store.apply([], pass(second, {}), null);
  }
  expect(store.load(1)).toBe(0);
});

it('knows no load of a process that is new, and none of one that has ended', () => {
  const store = new ProcessStore();
  store.apply([process(1)], pass(1, { 1: {} }), null);
  store.apply([process(2)], pass(2, { 2: { user: 99 } }), null);
  expect(store.load(2)).toBeNull();
  store.apply([], pass(3, {}), Uint32Array.of(2));
  expect(store.byId.has(2)).toBe(false);
  expect(store.usage(2)).toBeUndefined();
  expect(store.load(2)).toBeNull();
});

it('survives time that stands still or runs backwards', () => {
  const store = new ProcessStore();
  store.apply([process(1)], pass(5, { 1: { user: 1 } }), null);
  store.apply([], pass(5, { 1: { user: 2 } }), null);
  store.apply([], pass(4, { 1: { user: 3 } }), null);
  expect(store.load(1)).toBeNull();
});

it('tells which files are running, and which ones to look at again', () => {
  const store = new ProcessStore();
  store.apply([process(1, { program: 50 }), process(2, { program: 50 }), process(3)], null, null);
  expect(store.isRunning(50)).toBe(true);
  expect(store.isRunning(0)).toBe(false);
  expect(store.takeTouchedPrograms()).toEqual([50]);
  expect(store.takeTouchedPrograms()).toEqual([]);

  store.apply([process(1, { program: 60 })], null, null); // it started another program
  expect(store.isRunning(50)).toBe(true);
  store.apply([], null, Uint32Array.of(2));
  expect(store.isRunning(50)).toBe(false);
  expect(store.isRunning(60)).toBe(true);
  expect(store.takeTouchedPrograms().sort()).toEqual([50, 60]);
});

it('finds the children of a process', () => {
  const store = new ProcessStore();
  store.apply([process(1), process(2, { parent: 1 }), process(3, { parent: 2 })], null, null);
  expect(store.childrenOf(1).map(({ id }) => id)).toEqual([2]);
});
