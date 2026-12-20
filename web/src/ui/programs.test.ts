import { expect, it } from 'vitest';

import { ProcessStore } from '../store/processes';
import { ProgramStore, type ProcessExit } from '../store/programs';
import { process } from '../store/testing';
import { describeStarts, formatExit, inspectProgram, startedBy } from './programs';

const exit = (status: number, lasted = 0.25): ProcessExit => ({
  program: 7,
  path: '',
  process: 0,
  status,
  lasted,
});

it('says how a process ended', () => {
  expect(formatExit(exit(0))).toBe('after 250 ms, all went well');
  expect(formatExit(exit(3 << 8, 0.0012))).toBe('after 1.2 ms, with error code 3');
  expect(formatExit(exit(11))).toContain('SIGSEGV');
  expect(formatExit(exit(128 + 11))).toContain('SIGSEGV'); // with a core dump
  expect(formatExit(exit(40))).toContain('number 40');
});

it('tells what happened to a program, and who started it', () => {
  const programs = new ProgramStore();
  const start = { program: 7, path: '', parent: 1 };
  programs.apply({ starts: [start, start], exits: [exit(0), exit(256)], lost: 0, denials: [] }, 1);
  const program = programs.get(7);
  if (program === undefined) {
    throw new Error('no program');
  }
  const told = new Map(inspectProgram(program));
  expect(told.get('Started')).toContain('2 ×');
  expect(told.get('Ended')).toBe('2 ×, 1 of them with an error');
  expect(told.get('Last end')).toContain('error code 1');

  const processes = new ProcessStore();
  expect(startedBy(program, processes)).toEqual([]); // gone by now
  processes.apply([process(1, { name: 'ma\u202eke' })], null, null);
  expect(startedBy(program, processes)[0]?.name).toBe('Started by: ma⟨U+202E⟩ke');
});

it('says what the list of inhabitants misses', () => {
  const programs = new ProgramStore();
  programs.apply(
    { starts: [{ program: 7, path: '', parent: 0 }], exits: [], lost: 4, denials: [] },
    1,
  );
  expect(describeStarts(programs, 1)).toBe(
    'Programs started since you opened the city: 1, 4 more not shown',
  );
  expect(describeStarts(programs, 0)).toContain('isn’t seen');
  expect(describeStarts(programs, null)).toBe('');
});
