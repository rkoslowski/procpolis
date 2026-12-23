import { describe, expect, it } from 'vitest';

import { expectSound, many, modelsIn, quarterOf, thing } from './landmark-testing';
import { BLOCKS } from './people';
import { placeTacheles } from './tacheles';

const GROUND = { x: 0.86, z: -0.86, width: 0.16, depth: 0.3 };
const guests = (height: number) =>
  [BLOCKS.foreign, BLOCKS.hidden, BLOCKS.homeless].map((id) =>
    thing(id, { height, shade: height > 0 ? 'info' : 'quiet' }),
  );

describe('placeTacheles', () => {
  it('has a place on its ground for everyone', () => {
    const sections = { Guests: [...guests(1), ...many('more', 5)], New: [thing('else')] };
    expectSound(placeTacheles(quarterOf(sections), GROUND), GROUND, sections);
  });

  it('lights more windows for more people, and none for nobody', () => {
    const lights = (height: number) =>
      modelsIn(placeTacheles(quarterOf({ Guests: guests(height) }), GROUND), 'guestLight').length;
    expect(lights(0)).toBe(0);
    expect(lights(0.1)).toBeGreaterThan(0);
    expect(lights(0.8)).toBeGreaterThan(3 * lights(0.1));
  });

  it('shows only cracks of light where people are hidden', () => {
    const plan = placeTacheles(quarterOf({ Guests: guests(0.5) }), GROUND);
    const cracks = modelsIn(plan, 'guestCrack');
    expect(new Set(cracks.map(({ place }) => place))).toEqual(new Set([BLOCKS.hidden]));
  });
});
