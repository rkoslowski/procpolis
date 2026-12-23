import { expect, it } from 'vitest';

import { hourOf, hourText } from './clock';

it('writes hours as on a clock', () => {
  expect([0, 9.25, 15.5, 23.999, 24].map(hourText)).toEqual([
    '00:00',
    '09:15',
    '15:30',
    '00:00',
    '00:00',
  ]);
});

it('reads the hour of a date', () => {
  expect(hourOf(new Date(2026, 0, 1, 22, 30))).toBe(22.5);
});
