import { describe, expect, it } from 'vitest';

import { placeFireStation } from './fire-station';
import { expectSound, many, modelsIn, plotOf, quarterOf, thing } from './landmark-testing';

const GROUND = plotOf('Fire station');
const place = (...shades: ('quiet' | number)[]) =>
  placeFireStation(
    quarterOf({ Devices: shades.map((shade, i) => thing(String(i), { shade })) }),
    GROUND,
  );

describe('placeFireStation', () => {
  it.each([1, 13, 24])('has a gate on its ground for each of %i devices', (n) => {
    const sections = { Devices: many('interrupts', n, { shade: 0.4 }) };
    const plan = placeFireStation(quarterOf(sections), GROUND);
    expectSound(plan, GROUND, sections);
    expect(modelsIn(plan, 'fireBay')).toHaveLength(n);
  });

  it('lets one gate stand for several when there are too many', () => {
    const gates = modelsIn(place(...Array.from({ length: 200 }, () => 0.4)), 'fireBay');
    expect(gates.length).toBeLessThanOrEqual(24);
  });

  it('flashes only for devices that call, the more often the faster, and never too fast', () => {
    const lamps = modelsIn(place('quiet', 0.1, 1), 'fireLamp');
    expect(lamps.map(({ place: id }) => id)).toEqual(['1', '2']);
    const [slow = 0, fast = 0] = lamps.map(({ move }) => move?.pace);
    expect(fast).toBeGreaterThan(slow);
    expect(fast).toBeLessThan(3);
  });
});
