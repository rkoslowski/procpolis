import { describe, expect, it } from 'vitest';

import { expectSound, many, modelsIn, quarterOf, thing, plotOf } from './landmark-testing';
import { placeWesthafen } from './westhafen';

const GROUND = plotOf('Shipyard');
const RUNS = thing('running', { shade: 'good' });
const NEXT = thing('next', { shade: 'info' });

describe('placeWesthafen', () => {
  it.each([0, 1, 9])('has a place on its ground for %i of everything', (n) => {
    const sections = {
      Systems: [RUNS, NEXT, ...many('images', n, { shade: 'quiet' })],
    };
    expectSound(placeWesthafen(quarterOf(sections), GROUND), GROUND, sections);
  });

  it('puts the running image into the water, the next one on the slipway, and others into the dock', () => {
    const plan = placeWesthafen(
      quarterOf({ Systems: [NEXT, thing('old', { shade: 'quiet' }), RUNS] }),
      GROUND,
    );
    const front = (id: string) => plan.places.find((place) => place.id === id)?.box.z ?? 0;
    expect(front('running')).toBeGreaterThan(front('next'));
    expect(front('next')).toBeGreaterThan(front('old'));
    expect(modelsIn(plan, 'shipLights').map(({ place }) => place)).toEqual(['running']);
    expect(modelsIn(plan, 'slip', 'dock')).toHaveLength(2);
  });

  it('leaves the boot menu to the info panel', () => {
    const plan = placeWesthafen(
      quarterOf({ Systems: [RUNS], 'Boot menu': many('boot', 2) }),
      GROUND,
    );
    expect(plan.places.filter(({ building }) => building !== null)).toHaveLength(1);
  });

  it('has nothing in the dock without old images', () => {
    expect(modelsIn(placeWesthafen(quarterOf({ Systems: [RUNS] }), GROUND), 'dock')).toEqual([]);
  });
});
