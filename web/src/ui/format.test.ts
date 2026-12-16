import { expect, it } from 'vitest';

import { formatUsage } from './format';

it('shows how full a disk is, like df', () => {
  const GiB = 2 ** 30;
  // 10 GiB are reserved for root: 50 of the other 90 are used.
  expect(formatUsage(100 * GiB, 50 * GiB, 40 * GiB)).toBe('40.0 GiB free of 100.0 GiB (56% used)');
  expect(formatUsage(GiB, 0, 0)).toBe('0 B free of 1.0 GiB (100% used)');
  expect(formatUsage(0, 0, 0)).toBeNull();
});
