import { expect, it } from 'vitest';

import { bundled } from './landmark';
import { many, thing } from './landmark-testing';

it('lets one building stand for several when there are too many', () => {
  const few = many('core', 16);
  expect(bundled(few, 16)).toBe(few);

  const crowd = Array.from({ length: 33 }, (_, i) =>
    thing(`core/${String(i)}`, {
      level: i < 3 ? 1 : 0,
      shade: i === 32 ? 'weak' : 0.5,
      people: [i],
    }),
  );
  const some = bundled(crowd, 16);
  expect(some.length).toBe(11);
  expect(some[0]).toMatchObject({
    name: 'core/0 to core/2',
    level: 1,
    shade: 0.5,
    summary: '3 together',
    links: ['core/0', 'core/1', 'core/2'],
    people: [0, 1, 2],
  });
  expect(some.at(-1)?.shade).toBe('weak');
  expect(some.flatMap(({ links }) => links)).toEqual(crowd.map(({ id }) => id));
});
