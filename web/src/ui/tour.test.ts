import { describe, expect, it } from 'vitest';

import type { Network } from './network';
import { planTour, valueAt } from './tour';

const NETWORK: Network = {
  north: [],
  south: [{ id: 'quarter/Gasometer', name: 'Gasometer', value: '40 % in use', needsCare: false }],
};

describe('the tour', () => {
  it('begins with the whole city', () => {
    const [first] = planTour(() => true);
    expect(first?.id).toBeNull();
  });

  it('goes to each place once', () => {
    const ids = planTour(() => true).map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(8);
  });

  it('leaves out what a city lacks', () => {
    const ids = planTour((id) => id !== 'quarter/TV Tower').map(({ id }) => id);
    expect(ids).not.toContain('quarter/TV Tower');
    expect(planTour(() => false).map(({ id }) => id)).toEqual([null]);
  });

  it('says what a place says right now', () => {
    const stops = planTour(() => true);
    const value = (id: string | null, load: string | null = null): string | undefined =>
      stops.filter((stop) => stop.id === id).map((stop) => valueAt(stop, NETWORK, load))[0];
    expect(value('quarter/Gasometer')).toBe('40 % in use');
    expect(value('quarter/Reichstag')).toBe('');
    expect(value(null)).toBe('');
    expect(value('load/', '2.1')).toBe('Load 2.1');
    expect(value('load/')).toBe('');
  });
});
