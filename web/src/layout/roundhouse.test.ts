import { describe, expect, it } from 'vitest';

import { expectSound, many, modelsIn, plotOf, quarterOf, thing } from './landmark-testing';
import type { Building } from './quarter';
import { placeRoundhouses, STALLS } from './roundhouse';

const GROUND = plotOf('Storage');
const plan = (...disks: Building[]) => placeRoundhouses(quarterOf({ Disks: disks }), GROUND);

describe('placeRoundhouses', () => {
  it.each([0, 1, 2, 3, 4])('has room for %i disks on its ground', (n) => {
    const sections = { Disks: many('disk', n) };
    const all = placeRoundhouses(quarterOf(sections), GROUND);
    expectSound(all, GROUND, sections);
    expect(modelsIn(all, 'engineStall')).toHaveLength(n * STALLS);
  });

  it('puts many disks together', () => {
    expect(modelsIn(plan(...many('disk', 30)), 'turntable')).toHaveLength(4);
  });

  it.each([
    [0, 0],
    [0.03, 1],
    [0.42, 4],
    [1, 10],
  ])('has a locomotive for each tenth of a disk that is %f full', (share, locomotives) => {
    const all = plan(thing('disk', { level: share }));
    expect(modelsIn(all, 'locomotive')).toHaveLength(locomotives);
  });

  it('has none for a disk that nobody can look into', () => {
    expect(modelsIn(plan(thing('disk', { level: null })), 'locomotive')).toHaveLength(0);
  });

  it('turns the table of a disk that is read or written, the more the faster', () => {
    const all = plan(...[0, 0.3, 1].map((pace) => thing(`at ${String(pace)}`, { pace })));
    const [idle = 1, slow = 0, fast = 0] = modelsIn(all, 'turntable').map(
      ({ move }) => move?.pace ?? 0,
    );
    expect(idle).toBe(0);
    expect(slow).toBeGreaterThan(0);
    expect(fast).toBeGreaterThan(slow);
  });

  it('leaves the front of the circle free for the way in', () => {
    const all = plan(thing('disk', { level: 1 }));
    const table = modelsIn(all, 'turntable')[0]?.box;
    const middle = (table?.x ?? 0) + (table?.width ?? 0) / 2;
    const front = (table?.z ?? 0) + (table?.depth ?? 0);
    for (const { box } of modelsIn(all, 'locomotive')) {
      const isBefore = box.z + box.depth / 2 > front;
      expect(isBefore && Math.abs(box.x + box.width / 2 - middle) < 3).toBe(false);
    }
  });
});
