import { describe, expect, it } from 'vitest';

import { FactStore } from '../store/facts';
import { facts } from '../store/testing';
import { planQuarters } from './civic';
import { placeQuarters } from './civic-layout';
import { Desk } from './quarter';
import { programOf, programSpot, registry, type Registered } from './registry';

const program = (path: string, values: Partial<Registered> = {}): Registered => ({
  key: path,
  path,
  starts: 1,
  failures: 0,
  ...values,
});

const watching = (watched: number): FactStore => {
  const store = new FactStore();
  store.apply([facts('lives', { '': { watched } })]);
  return store;
};

const entries = (programs: readonly Registered[], store = new FactStore()) =>
  registry(new Desk(store), programs).buildings;

describe('the registry', () => {
  it('finds the program of each of its buildings, and no others', () => {
    for (const key of [7, '/usr/bin/cc', '/tmp/7', '']) {
      expect(programOf(programSpot(key))).toBe(key);
    }
    expect(programOf('lives/')).toBeNull();
    expect(programOf('kernel/')).toBeNull();
  });

  it('is sorted by name, so that nobody moves when one is started more often', () => {
    const names = (first: number): string[] =>
      entries([program('/usr/bin/ld', { starts: first }), program('/bin/as', { starts: 5 })]).map(
        ({ name }) => name,
      );
    expect(names(1)).toEqual(['as', 'ld']);
    expect(names(1000)).toEqual(['as', 'ld']);
  });

  it('shows frequent programs higher and failing ones hotter', () => {
    const [bad, good, worse] = entries([
      program('/a', { starts: 4, failures: 1 }),
      program('/b', { starts: 400 }),
      program('/c', { starts: 0, failures: 3 }), // started more than a minute ago
    ]);
    expect(good?.height).toBeGreaterThan(bad?.height ?? 1);
    expect(good?.shade).toBe('good');
    expect(bad?.shade).toBe(0.625);
    expect(worse?.shade).toBe(1);
    expect(entries([program('/b', { starts: 1e9 })])[0]?.height).toBe(1);
  });

  it('says whether the kernel reports, and nothing for an old recording', () => {
    expect(entries([])).toEqual([]);
    expect(entries([], watching(1))[0]?.name).toBe('The kernel reports');
    expect(entries([], watching(0))[0]?.name).toBe('Nobody reports');
  });

  it('is where the light of programs without a place goes', () => {
    const { places } = placeQuarters(
      planQuarters(watching(1), undefined, undefined, [program('/x')]),
    );
    const ids = places.map(({ id }) => id);
    expect(ids).toContain('quarter/Town hall/Registry');
    expect(ids).toContain(programSpot('/x'));
    expect(ids.filter((id) => id === 'lives/')).toHaveLength(1);
  });
});
