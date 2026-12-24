import { expect, it } from 'vitest';

import { clockText } from './player';

it('writes how far a recording is', () => {
  expect([0, 9999, 65_000, 3_725_000].map(clockText)).toEqual(['0:00', '0:09', '1:05', '1:02:05']);
});
