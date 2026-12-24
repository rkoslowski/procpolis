import { expect, it } from 'vitest';

import { MOST_TRAINS, startOf, trafficOf, trainsFor } from './ringbahn';

const trains = (load: number, now = 0): number => trainsFor(trafficOf(load, 16), now);

it('has ten trains when every processor has work, and more when programs wait', () => {
  expect(trains(0)).toBe(0);
  expect(trains(0.05)).toBe(1);
  expect(trains(1.6)).toBe(1);
  expect(trains(8)).toBe(5);
  expect(trains(16)).toBe(10);
  expect(trains(24)).toBe(15);
  expect(trains(32)).toBe(MOST_TRAINS);
  expect(trains(500)).toBe(MOST_TRAINS);
});

it('works without known processors', () => {
  expect(trainsFor(trafficOf(0, 0), 0)).toBe(0);
  expect(trainsFor(trafficOf(1, 0), 0)).toBe(10);
});

it('doesn’t let a train come and go when the load moves around a limit', () => {
  expect(trains(8.1, 5)).toBe(6);
  expect(trains(7.9, 6)).toBe(6);
  expect(trains(7.4, 6)).toBe(5);
  expect(trains(0, 1)).toBe(0);
});

it('spreads the trains of both directions over the whole line', () => {
  const all = Array.from({ length: MOST_TRAINS }, (_, train) => startOf(train));
  for (const way of [1, -1]) {
    const starts = all.filter(([one]) => one === way).map(([, at]) => at);
    expect(starts.toSorted((a, b) => a - b)).toEqual([
      0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9,
    ]);
  }
});
