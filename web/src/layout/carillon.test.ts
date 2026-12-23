import { describe, expect, it } from 'vitest';

import { placeCarillon } from './carillon';
import { expectSound, many, modelsIn, quarterOf, thing, plotOf } from './landmark-testing';

const GROUND = plotOf('Bell tower');

describe('placeCarillon', () => {
  it.each([0, 1, 13, 200])('has a place on its ground for %i of everything', (n) => {
    const sections = {
      Devices: many('interrupts', n, { shade: 0.4 }),
      Processors: many('processors', n),
      'Follow-up work': many('softirqs', n, { shade: 'quiet' }),
      'Something new': [thing('else')],
    };
    expectSound(placeCarillon(quarterOf(sections), GROUND), GROUND, sections);
  });

  it('lets only bells shine that ring', () => {
    const plan = placeCarillon(
      quarterOf({ Devices: [thing('1', { shade: 0.7 }), thing('2', { shade: 'quiet' })] }),
      GROUND,
    );
    expect(modelsIn(plan, 'bell').map(({ place }) => place)).toEqual(['1', '2']);
    const [peal, ...others] = modelsIn(plan, 'peal');
    expect(peal).toMatchObject({ place: '1', tint: 0.7, lit: true });
    expect(others).toEqual([]);
  });

  it('swings bells that ring, the more often the faster, with what shines on them', () => {
    const plan = placeCarillon(
      quarterOf({
        Devices: ['quiet' as const, 0.1, 0.9].map((shade, i) => thing(String(i), { shade })),
      }),
      GROUND,
    );
    const paces = modelsIn(plan, 'bell').map(({ move }) => move?.pace ?? 0);
    expect(paces[0]).toBe(0);
    expect(paces[2]).toBeGreaterThan(paces[1] ?? 0);
    expect(modelsIn(plan, 'peal').map(({ move }) => move)).toEqual(
      modelsIn(plan, 'bell').flatMap(({ move }) => (move ? [move] : [])),
    );
  });
});
