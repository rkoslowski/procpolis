import { describe, expect, it } from 'vitest';

import { expectSound, modelsIn, plotOf, quarterOf, thing } from './landmark-testing';
import { BLOCKS } from './people';
import { placeTacheles } from './tacheles';

const GROUND = plotOf('Tacheles');
const people = (count: number) => ({ people: Array.from({ length: count }, (_, i) => i) });
const sections = (old: number, others: number) => ({
  'Old programs': [thing(BLOCKS.homeless, people(old))],
  Hostel: [thing(BLOCKS.foreign, people(others)), thing(BLOCKS.hidden)],
});
const lights = (old: number, others: number) => {
  const all = modelsIn(placeTacheles(quarterOf(sections(old, others)), GROUND), 'guestLight');
  const ruin = all.filter(({ place }) => place === BLOCKS.homeless).length;
  return { ruin, hostel: all.length - ruin };
};

describe('placeTacheles', () => {
  it('has the ruin for old programs and one hostel for all others, on its ground', () => {
    const plan = placeTacheles(quarterOf(sections(3, 9)), GROUND);
    expectSound(plan, GROUND, sections(3, 9));
    expect(plan.places.map(({ id }) => id)).toEqual([
      'quarter/Test',
      'quarter/Test/Old programs',
      BLOCKS.homeless,
      'quarter/Test/Hostel',
    ]);
  });

  it('lights more windows for more programs, and none for none', () => {
    expect(lights(0, 0)).toEqual({ ruin: 0, hostel: 0 });
    expect(lights(1, 0).ruin).toBeGreaterThan(0);
    expect(lights(60, 0).ruin).toBeGreaterThan(2 * lights(2, 0).ruin);
    expect(lights(0, 60).hostel).toBeGreaterThan(lights(0, 2).hostel);
    expect(lights(0, 60).ruin).toBe(0);
  });
});
