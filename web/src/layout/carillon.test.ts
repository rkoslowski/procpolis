import { describe, expect, it } from 'vitest';

import { placeCarillon } from './carillon';
import { expectSound, many, modelsIn, quarterOf, thing } from './landmark-testing';

const GROUND = { x: -0.4, z: -0.86, width: 0.17, depth: 0.3 };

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
});
