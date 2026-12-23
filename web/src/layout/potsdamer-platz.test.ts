import { describe, expect, it } from 'vitest';

import { expectSound, many, modelsIn, quarterOf, thing } from './landmark-testing';
import { placePotsdamerPlatz } from './potsdamer-platz';

const GROUND = { x: 2.06, z: -0.9, width: 0.4, depth: 0.34 };
const place = (sections: Parameters<typeof quarterOf>[0]) =>
  placePotsdamerPlatz(quarterOf(sections), GROUND);

describe('placePotsdamerPlatz', () => {
  it.each([0, 1, 8, 42, 150])('has a place on its ground for %i of everything', (n) => {
    const sections = {
      Apps: many('apps', n, { people: [1] }),
      Runtimes: many('runtimes', n, { height: 1 }),
      'Add-ons': many('add-ons', n, { shade: 'quiet' }),
      Repositories: [...many('large', Math.min(n, 8)), ...many('small', n, { height: 0.04 })],
      'Container images': many('images', n),
      'Image storage': many('storage', Math.min(n, 8)),
      'Something new': [thing('else')],
    };
    expectSound(place(sections), GROUND, sections);
  });

  it('is as high for the same disk space, whatever it is', () => {
    const { places } = place({
      Apps: [thing('app', { height: 0.75 })],
      Runtimes: [thing('runtime', { height: 0.75 })],
      'Container images': [thing('image', { height: 0.75 })],
      Repositories: [thing('repository', { height: 0.75 })],
    });
    const heights = places.filter((p) => p.building !== null).map(({ box }) => box.height);
    // Give or take a lobby and a crown: a third more or less is hardly to be seen in a skyline.
    expect(heights).toHaveLength(4);
    expect(Math.max(...heights) / Math.min(...heights)).toBeLessThan(1.33);
  });

  it('grows by a floor for more disk space, and never shrinks', () => {
    const floors = [0.04, 0.2, 0.4, 0.6, 0.8, 1].map(
      (height) => modelsIn(place({ Apps: [thing('a', { height })] }), 'glassFloor').length,
    );
    expect(floors).toEqual([...floors].sort((a, b) => a - b));
    expect(new Set(floors).size).toBe(floors.length);
  });

  it('stands with the small ones in front, and lists the largest first', () => {
    const { places } = place({
      Apps: [thing('b', { height: 0.5 }), thing('c', { height: 0.9 }), thing('a', { height: 0.1 })],
    });
    const apps = places.filter((p) => p.building !== null);
    expect(apps.map(({ id }) => id)).toEqual(['c', 'b', 'a']);
    expect(apps[2]?.box.z).toBeGreaterThanOrEqual(apps[0]?.box.z ?? Infinity);
  });

  it('has lights on only where something runs', () => {
    const plan = place({
      Apps: [thing('runs', { people: [1] }), thing('installed')],
      Runtimes: [thing('in use', { people: [1, 2] }), thing('unused')],
      'Container images': [thing('started', { people: [3] }), thing('stored', { people: [] })],
    });
    const lit = modelsIn(plan, 'glassLight', 'brickLight', 'crateLight');
    expect(new Set(lit.map((piece) => piece.place))).toEqual(
      new Set(['runs', 'in use', 'started']),
    );
  });

  it('is gray where nobody needs it', () => {
    const plan = place({ Runtimes: [thing('old', { shade: 'quiet' }), thing('needed')] });
    const gray = plan.pieces.filter(({ tint }) => tint === 'quiet').map((piece) => piece.place);
    expect(new Set(gray)).toEqual(new Set(['old']));
  });

  it('gives a tent only to a repository with something in it', () => {
    const plan = place({
      Repositories: [thing('system', { height: 0.6 }), thing('empty', { height: 0.05 })],
    });
    expect(modelsIn(plan, 'forumTent').map((piece) => piece.place)).toEqual(['system']);
    expect(modelsIn(plan, 'platzKiosk').map((piece) => piece.place)).toEqual(['empty']);
  });
});
