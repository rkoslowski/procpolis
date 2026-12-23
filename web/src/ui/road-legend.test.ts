import { expect, it } from 'vitest';

import type { Road } from '../layout/roads';
import { describeRoads } from './road-legend';

const road = (values: Partial<Road>): Road => ({
  kind: 'pipe',
  to: 1,
  count: 1,
  sent: 0,
  received: 0,
  ...values,
});

it('says what each color is, how many there are, and if some are left out', () => {
  const libraries = Array.from({ length: 200 }, (_, to) => road({ kind: 'library', to }));
  expect(
    describeRoads([
      road({ count: 3 }),
      road({ to: 2 }),
      road({ kind: 'network', sent: 2048 }),
      ...libraries,
    ]).map(({ text }) => text),
  ).toEqual([
    'Network: 1, 2.0 KiB out, 0 B in per second',
    'Pipes: 4, to 2 places',
    'Shared libraries: 200, 80 drawn',
  ]);
  expect(describeRoads([])).toEqual([]);
});
