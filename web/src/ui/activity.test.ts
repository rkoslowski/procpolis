import { expect, it } from 'vitest';

import { OpenKind } from '../protocol/generated/procpolis/proto/open-kind.js';
import { ProcessStore } from '../store/processes';
import { activity, process } from '../store/testing';
import { formatOpen, formatThreads, inspectActivity } from './activity';

it('has words for every kind of open file that the schema knows', () => {
  const kinds = Object.values(OpenKind).filter((kind) => typeof kind === 'number');
  for (const kind of kinds) {
    const open = kinds.map((other) => (other === kind ? 2 : 0));
    const isOther = kind === OpenKind.Other;
    expect(formatOpen(open) === '2 others').toBe(isOther);
  }
  expect(formatOpen([1, 0, 12])).toBe('12 sockets, 1 file');
  expect(formatOpen([0, 0])).toBe('nothing');
  expect(formatOpen([])).toBe('hidden from the collector');
  expect(formatOpen([...kinds.map(() => 0), 3])).toBe('3 others'); // from a newer collector
});

it('counts threads with the same name', () => {
  expect(formatThreads('main\0pool\0pool\0a\u202e\0')).toBe('pool ×2, main, a⟨U+202E⟩');
  expect(formatThreads('')).toBe('');
});

it('says what is hidden, and who would be ended first', () => {
  const store = new ProcessStore();
  const subject = process(1, { processors: '0-3', terminal: 34816, session: 4, pid: 5 });
  store.apply([subject, process(2)], null, null, [
    activity(1, { read: null, written: null, processor: 2 }),
    activity(2, { oomScore: 800 }),
  ]);
  const texts = new Map(inspectActivity(subject, store));
  expect(texts.get('Disks')).toBe('hidden from the collector');
  expect(texts.get('Processors')).toBe('last on 2, may use 0-3');
  expect(texts.get('If memory runs out')).toContain('1 other would be ended first');
  expect(texts.get('Terminal')).toBe('pts/0');
  expect(texts.get('Session')).toContain('left behind');
});

it('says how much a process uses the GPU, now and in all', () => {
  const store = new ProcessStore();
  const subject = process(1);
  store.apply([subject], null, null, [activity(1, { readNs: 0n, gpuTime: 60 })]);
  store.apply([], null, null, [
    activity(1, { readNs: 2_000_000_000n, gpuTime: 61, gpuMemory: 3 * 2 ** 20 }),
  ]);
  expect(new Map(inspectActivity(subject, store)).get('GPU')).toBe(
    '50% busy now, 1 min 1 s of work in all, 3.0 MiB of graphics memory',
  );
  const idle = process(2);
  store.apply([idle], null, null, [activity(2)]);
  expect(new Map(inspectActivity(idle, store)).has('GPU')).toBe(false);
});
