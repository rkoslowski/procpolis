import { expect, it } from 'vitest';

import type { Road } from '../layout/roads';
import { describeRoads } from './road-legend';

const road = (values: Partial<Road>): Road => ({
  kind: 'program',
  to: 1,
  count: 1,
  pipes: 0,
  sent: 0,
  received: 0,
  ...values,
});

it('says what each color is, how many there are, and if some are left out', () => {
  const many = Array.from({ length: 200 }, (_, to) => road({ to }));
  const texts = (...roads: Road[]) => describeRoads(roads).map(({ text }) => text);
  expect(
    texts(road({ count: 3, pipes: 1 }), road({ to: 2 }), road({ kind: 'network', sent: 2048 })),
  ).toEqual([
    'Network: 1, 2.0 KiB out, 0 B in per second',
    'Other programs here: 4, to 2 places, 1 over pipes, the others over local sockets',
  ]);
  expect(texts(road({ count: 2, pipes: 2 }))).toEqual([
    'Other programs here: 2, to 1 place, over pipes',
  ]);
  expect(texts(...many)).toEqual(['Other programs here: 200, over local sockets, 80 drawn']);
  expect(describeRoads([])).toEqual([]);
});
