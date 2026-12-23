import { describe, expect, it } from 'vitest';

import { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';
import { pickPlace } from './civic-layout';
import { expectSound, many, modelsIn, plotOf, quarterOf, thing } from './landmark-testing';
import type { Building, Shade } from './quarter';
import { placeTvTower } from './tv-tower';

const GROUND = plotOf('TV Tower');

const sensor = (id: string, level: number, shade: Shade = level, critical = 0): Building =>
  thing(id, { level, shade, facts: [{ ...fact(critical), group: 'sensors', item: id }] });
const fact = (value: number) => {
  const unit = FactUnit.Celsius;
  return { group: 'sensors', item: '', key: 'critical', value, unit, counter: false };
};
const fan = (id: string, level: number): Building => thing(id, { level, shade: level });
const plan = (sections: Parameters<typeof quarterOf>[0]) =>
  placeTvTower(quarterOf(sections), GROUND);

describe('placeTvTower', () => {
  it.each([0, 1, 13, 80])('has a place on its ground for %i of everything', (n) => {
    const sections = {
      Thermometers: many('heat', n, { level: 1, shade: 1 }),
      Fans: Array.from({ length: Math.min(n, 10) }, (_, i) => fan(`fan ${String(i)}`, 1)),
      Electricity: many('meter', n),
    };
    expectSound(plan(sections), GROUND, sections);
  });

  it('lets a fan stand for several when there are too many', () => {
    const fans = Array.from({ length: 25 }, (_, i) => fan(`fan ${String(i)}`, 1));
    expect(modelsIn(plan({ Fans: fans }), 'coolingUnit').length).toBeLessThanOrEqual(10);
  });

  it('shows the three thermometers that are closest to their limit, in their usual order', () => {
    const shades = [0.2, 0.7, 0.4, 0.1, 0.9];
    const all = plan({ Thermometers: shades.map((shade, i) => sensor(String(i), 0.5, shade)) });
    expect(modelsIn(all, 'thermometer').map(({ place }) => place)).toEqual(['1', '2', '4']);
    // And the sphere has the color of the first of them.
    expect(modelsIn(all, 'sphereGlow').map(({ tint }) => tint)).toEqual([0.9]);
    expect(modelsIn(plan({}), 'sphereGlow')).toEqual([]);
  });

  it('lists the thermometers when somebody clicks on the sphere', () => {
    const tower = plan({ Thermometers: [sensor('heat', 0.5)] });
    const glow = modelsIn(tower, 'sphereGlow')[0]?.box;
    const origin = {
      x: (glow?.x ?? 0) + (glow?.width ?? 0) / 2,
      y: (glow?.base ?? 0) + (glow?.height ?? 0) / 2,
      z: 0,
    };
    const hit = pickPlace(tower, { origin, direction: { x: 0, y: 0, z: -1 } });
    expect(hit?.place.id).toBe('quarter/Test/Thermometers');
  });

  it('raises the column with the temperature and marks a limit that makes sense', () => {
    const column = (level: number) =>
      modelsIn(plan({ Thermometers: [sensor('heat', level)] }), 'mercury')[0]?.box.height ?? 0;
    expect(column(0.8)).toBeCloseTo(2 * column(0.4));
    const marks = (critical: number) =>
      modelsIn(plan({ Thermometers: [sensor('heat', 0.5, 0, critical)] }), 'limit').length;
    expect([85, 0, 65261].map(marks)).toEqual([1, 0, 0]);
  });

  it('turns the fans that run, the faster the brighter', () => {
    const all = plan({ Fans: [fan('fast', 1), fan('slow', 0.3), fan('off', 0)] });
    expect(modelsIn(all, 'fanBlades').map(({ move }) => move?.pace)).toEqual([1, 0.3, 0]);
    expect(modelsIn(all, 'fanRing').map(({ tint }) => tint)).toEqual([1, 0.3, undefined]);
  });
});
