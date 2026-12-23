import { describe, expect, it } from 'vitest';

import { expectSound, many, quarterOf, thing, plotOf } from './landmark-testing';
import { placePotsdamerPlatz } from './potsdamer-platz';

const GROUND = plotOf('Apps');
const place = (sections: Parameters<typeof quarterOf>[0]) =>
  placePotsdamerPlatz(quarterOf(sections), GROUND);
const apps = (...buildings: ReturnType<typeof thing>[]) => place({ 'Installed apps': buildings });

describe('placePotsdamerPlatz', () => {
  it.each([0, 1, 2, 8, 42, 150])('has a place on its ground for %i apps', (n) => {
    const sections = {
      'Installed apps': many('apps', n, { people: [1] }),
      Runtimes: many('runtimes', n),
    };
    const plan = place(sections);
    expectSound(plan, GROUND, sections);
    expect(plan.places.filter(({ building }) => building !== null)).toHaveLength(n);
  });

  it('grows by a floor for more disk space, and never shrinks', () => {
    const floors = [0.04, 0.2, 0.4, 0.6, 0.8, 1].map(
      (height) =>
        apps(thing('a', { height })).pieces.filter((p) => p.model.endsWith('Floor')).length,
    );
    expect(floors).toEqual([...floors].sort((a, b) => a - b));
    expect(new Set(floors).size).toBe(floors.length);
  });

  it('has the highest tower in the middle', () => {
    const { places } = apps(
      ...Array.from({ length: 9 }, (_, i) => thing(String(i), { height: (i + 1) / 10 })),
    );
    const awayFrom = (id: string): number => {
      const box = places.find((one) => one.id === id)?.box;
      const middle = { x: GROUND.x + GROUND.width / 2, z: GROUND.z + GROUND.depth / 2 };
      return box === undefined
        ? Infinity
        : Math.hypot(box.x + box.width / 2 - middle.x, box.z + box.depth / 2 - middle.z);
    };
    expect(awayFrom('8')).toBeLessThan(awayFrom('4'));
    expect(awayFrom('4')).toBeLessThan(awayFrom('0'));
  });

  it('has lights on only where something runs', () => {
    const plan = apps(thing('runs', { people: [1] }), thing('installed'));
    const lit = plan.pieces.filter((piece) => piece.lit === true);
    expect(new Set(lit.map((piece) => piece.place))).toEqual(new Set(['runs']));
  });
});
