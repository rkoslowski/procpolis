import { expect, it } from 'vitest';

import { arrange } from './inspector';

const many = (count: number): [string, string][] =>
  Array.from({ length: count }, (_, i) => [`fact ${String(i)}`, String(i)]);

it('starts with the value and what it is', () => {
  const card = arrange([['What', 'The memory.'], ['Now', '40% in use'], ...many(3)]);
  expect(card).toEqual({ now: '40% in use', about: 'The memory.', few: many(3), others: [] });
});

it('takes the size and the path of a file for that', () => {
  const card = arrange([
    ['Path', '/usr/bin/a'],
    ['Type', 'file'],
    ['Size', '3 KiB'],
  ]);
  expect(card).toMatchObject({ now: '3 KiB', about: '/usr/bin/a', few: [['Type', 'file']] });
});

it('hides all but a few facts, never a warning, and loses none', () => {
  const facts: [string, string][] = [...many(12), ['Note', 'Anyone may change it.']];
  const { few, others } = arrange(facts);
  expect(few[0]).toEqual(['Note', 'Anyone may change it.']);
  expect(few).toHaveLength(6);
  expect([...few, ...others]).toHaveLength(facts.length);
  // One more is not worth a click.
  expect(arrange(many(6)).others).toEqual([]);
});
