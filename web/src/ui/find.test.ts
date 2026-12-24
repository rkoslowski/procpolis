import { expect, it } from 'vitest';

import { planQuarters } from '../layout/civic';
import { placeQuarters } from '../layout/civic-layout';
import { FactStore } from '../store/facts';
import { FsStore } from '../store/fs-store';
import { ProcessStore } from '../store/processes';
import { columns, dir, facts, file, pass, process } from '../store/testing';
import { find } from './find';

const known = new FactStore();
known.apply([facts('modules', { gasket: { size: 4096 }, other: { size: 1 } })]);
known.apply([facts('memory', { '': { MemTotal: 100, MemAvailable: 60 } })]);
const plan = placeQuarters(planQuarters(known));

const processes = new ProcessStore();
processes.apply(
  [process(1, { name: 'browser' }), process(2, { name: 'browser' }), process(3, { name: 'gas' })],
  pass(1, { 1: { memory: 1024 }, 2: { memory: 4096 }, 3: {} }),
  null,
  [],
);

const store = new FsStore();
store.applyCreates(
  columns([
    dir(1, 0, '/usr'),
    dir(2, 1, 'bin'),
    dir(3, 1, 'share'),
    file(4, 2, 10, 'Notes'),
    file(5, 3, 10, 'notes.md'),
    file(6, 3, 10, 'my-notes.md'),
    file(7, 3, 10, 'evil‮notes'),
    file(8, 3, 10, 'notes-old'),
  ]),
);
store.applyDeletes(Uint32Array.of(8));

const search = (text: string) => find(text, plan, processes, store);
const names = (text: string) => search(text).map(({ name }) => name);

it('finds files by a part of their name, the best ones first', () => {
  expect(names('notes')).toEqual(['Notes', 'notes.md', 'evil⟨U+202E⟩notes', 'my-notes.md']);
  expect(search('  NOTES ')[0]).toEqual({
    id: 4,
    name: 'Notes',
    detail: '/usr/bin/Notes',
    kind: 'file',
  });
});

it('finds files by their path', () => {
  expect(names('share/notes')).toEqual(['notes.md']);
  expect(names('/usr/bin/notes')).toEqual(['Notes']);
  expect(names('bin/nothing')).toEqual([]);
});

it('names places before programs, and landmarks before what stands in them', () => {
  expect(search('gas').map(({ name, kind }) => [name, kind])).toEqual([
    ['Gasometer', 'place'],
    ['gasket', 'place'],
    ['gas', 'program'],
  ]);
});

it('names a program once, and leads to the busiest one', () => {
  const [found, ...others] = search('browser');
  expect(others).toEqual([]);
  expect(found?.id).toBe('process/2');
  expect(found?.detail).toContain('Running 2 times');
});

it('finds nothing if nothing was typed', () => {
  expect(search('')).toEqual([]);
  expect(search('   ')).toEqual([]);
});

it('shows only the best of very many', () => {
  const many = new FsStore();
  many.applyCreates(
    columns(Array.from({ length: 500 }, (_, i) => file(i + 1, 0, 1, `a${'b'.repeat(500 - i)}`))),
  );
  const found = find('a', { places: [], pieces: [] }, new ProcessStore(), many);
  expect(found).toHaveLength(24);
  expect(found[0]?.name).toBe('ab');
});
