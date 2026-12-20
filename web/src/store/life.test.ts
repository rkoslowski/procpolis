import { expect, it } from 'vitest';

import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import { FactStore } from './facts';
import { diskUse, findSharedMemory, isLeftBehind, lifeState, terminalName } from './life';
import { holdersOf } from './locks';
import { ProcessStore } from './processes';
import { activity, facts, pass, process } from './testing';

it('names terminals like /dev does', () => {
  expect(terminalName(0)).toBeNull();
  expect(terminalName(34816)).toBe('pts/0');
  expect(terminalName((137 << 8) | 5)).toBe('pts/261');
  expect(terminalName((136 << 8) | 0x100000)).toBe('pts/256'); // the other way to write it
  expect(terminalName(1026)).toBe('tty2');
  expect(terminalName(1088)).toBe('ttyS0');
  expect(terminalName(0xffffffff)).toContain('terminal');
});

it('finds those whose session lost the process that began it', () => {
  const store = new ProcessStore();
  const shell = process(1, { pid: 50, session: 50 });
  const child = process(2, { pid: 51, session: 50 });
  store.apply([shell, child, process(3, { session: 0 })], pass(1, { 1: {}, 2: {}, 3: {} }), null);
  expect(isLeftBehind(child, store)).toBe(false);
  store.apply([], pass(2, {}), Uint32Array.of(1));
  expect(isLeftBehind(child, store)).toBe(true);
  expect(lifeState(child, store)).toBe(4);
  expect(isLeftBehind(process(3, { session: 0 }), store)).toBe(false); // a kernel thread
  store.apply([], pass(3, { 2: { state: 'Z' } }), null);
  expect(lifeState(child, store)).toBe(0);
});

it('knows who has a PID now, even if the kernel gives it to the next one at once', () => {
  const store = new ProcessStore();
  store.apply([process(1, { pid: 7 })], null, null);
  store.apply([process(2, { pid: 7 })], null, Uint32Array.of(1));
  expect(store.withPid(7)?.id).toBe(2);
  store.apply([], null, Uint32Array.of(2));
  expect(store.withPid(7)).toBeUndefined();
});

it('computes how fast a process reads and writes, and doesn’t call hidden numbers nothing', () => {
  const store = new ProcessStore();
  const people = [process(1), process(2), process(3, { flags: ProcessFlags.KernelThread })];
  const [writer = process(0), hidden = process(0), thread = process(0)] = people;
  store.apply(people, null, null, [
    activity(1, { written: 100 }),
    activity(2, { read: null, written: null }),
  ]);
  expect(store.pace(1)).toBeUndefined();
  expect(diskUse(writer, store)).toBe(3);
  const later = { readNs: 5_000_000_000n, written: 100 + 5 * 2 ** 20, yielded: 50 };
  store.apply([], null, null, [activity(1, later)]);
  expect(store.pace(1)).toEqual({ read: 0, written: 2 ** 20, yielded: 10, preempted: 0, gpu: 0 });
  expect(diskUse(writer, store)).toBe(1);
  expect(diskUse(hidden, store)).toBe(4);
  expect(diskUse(thread, store)).toBe(4);
  store.apply([], null, null, [activity(1, { ...later, readNs: 10_000_000_000n })]);
  expect(diskUse(writer, store)).toBe(3);
});

it('finds memory that several processes have open', () => {
  const store = new ProcessStore();
  const piece = (inode: bigint) => ({ inode, size: 4096, name: 'm' });
  store.apply([process(1), process(2), process(3)], null, null, [
    activity(1, { memory: [piece(5n), piece(6n)] }),
    activity(3, { memory: [piece(5n)] }),
  ]);
  expect(findSharedMemory(store)).toEqual([
    { id: 'shared memory/5', name: 'm', size: 4096, people: [1, 3] },
  ]);
});

it('finds who holds a lock', () => {
  const store = new ProcessStore();
  store.apply([process(1, { pid: 7 }), process(2, { pid: 8 }), process(3, { pid: 9 })], null, null);
  const known = new FactStore();
  known.apply([
    facts('file locks', {
      '/a': { kind: 'POSIX', 'locked for reading by': '7, 8', waiting: '9, 1234' },
    }),
  ]);
  expect(holdersOf('/a', known, store)).toEqual([1, 2, 3]);
  expect(holdersOf('/b', known, store)).toEqual([]);
});
