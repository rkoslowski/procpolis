import { expect, it } from 'vitest';

import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { FsStore } from '../store/fs-store';
import { ProcessStore } from '../store/processes';
import { SignalCause } from '../store/signals';
import { columns, process, signal } from '../store/testing';
import { describeVictims, inspectFilesInUse, inspectSignals, inspectUsers } from './events';

it('says who sent a signal, and when', () => {
  const told = inspectSignals(
    [
      { ...signal({ number: 15, senderCommand: 'ki\u202ell', senderPid: 9 }), at: 90 },
      { ...signal({ number: 9, cause: SignalCause.OutOfMemory }), at: 40 },
      { ...signal({ number: 50, cause: SignalCause.Kernel }), at: 40 },
    ],
    100,
  );
  expect(told).toEqual([
    ['Last signals', 'SIGTERM: please end, from ki⟨U+202E⟩ll (9), 10 s ago'],
    ['', 'SIGKILL: end at once, from the kernel, because memory ran out, 1 min 0 s ago'],
    ['', 'signal 50, from the kernel, 1 min 0 s ago'],
  ]);
  expect(describeVictims([], 1)).toBe('');
  expect(describeVictims([{ ...signal(), at: 90 }], 100)).toContain('Once since');
});

it('says which files are used, and by whom', () => {
  const store = new FsStore();
  store.applyCreates(
    columns([
      { id: 1, parent: 0, kind: EntityKind.Dir, size: 0, name: '/data' },
      { id: 2, parent: 1, kind: EntityKind.File, size: 1, name: 'log' },
    ]),
  );
  const accesses = [
    { file: 2, process: 1, written: true },
    { file: 9, process: 5, written: true },
  ];
  expect(inspectFilesInUse(accesses, store)).toEqual([
    ['Writes right now', '/data/log, a file that is gone'],
  ]);
  const processes = new ProcessStore();
  processes.apply([process(1, { name: 'writer' })], null, null);
  expect(inspectUsers(accesses, processes)).toEqual([
    ['Written right now by', 'writer, a process that is gone'],
  ]);
  expect(inspectUsers([], processes)).toEqual([]);
});
