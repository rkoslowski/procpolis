import { describe, expect, it } from 'vitest';

import { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';
import { MODELS, pickPlace, type LandmarkModel } from './civic-layout';
import { METER } from './landmark';
import { building, type Building, type Quarter, type Shade } from './quarter';
import { placeTvTower } from './tv-tower';
import { plotOf } from './landmark-testing';

const GROUND = plotOf('TV Tower');

const thing = (
  id: string,
  level: number | null = null,
  shade: Shade = 'info',
  facts: Readonly<Record<string, number>> = {},
  unit: FactUnit = FactUnit.Celsius,
): Building =>
  building({
    id,
    name: id,
    summary: '',
    height: 0.5,
    shade,
    level,
    facts: Object.entries(facts).map(([key, value]) => ({
      group: 'sensors',
      item: id,
      key,
      value,
      unit,
      counter: false,
    })),
  });
const fan = (id: string, share: number): Building =>
  thing(id, share, share, { speed: share }, FactUnit.Rpm);
const plan = (sections: Readonly<Record<string, readonly Building[]>>) => {
  const quarter: Quarter = {
    name: 'TV Tower',
    about: '',
    summary: '',
    sections: Object.entries(sections).map(([name, buildings]) => ({ name, buildings })),
  };
  return placeTvTower(quarter, GROUND);
};
const models = (sections: Parameters<typeof plan>[0], model: LandmarkModel) =>
  plan(sections).pieces.filter((piece) => piece.model === model);

describe('placeTvTower', () => {
  it.each([0, 1, 13, 80])('has a place on its ground for %i of everything', (n) => {
    const many = (id: string, one: (id: string, i: number) => Building) =>
      Array.from({ length: n }, (_, i) => one(`${id}/${String(i)}`, i));
    const sections = {
      Thermometers: many('heat', (id) => thing(id, 1, 1, { critical: 90 })),
      Meters: many('meter', (id, i) => (i % 2 ? fan(id, 1) : thing(id, 1))),
      Power: many('power', (id, i) => thing(id, i % 2 ? 1 : null, 'good')),
      'Something new': [thing('else')],
    };
    const { places, pieces } = plan(sections);
    const buildings = places.filter((place) => place.building !== null);
    expect(buildings.map(({ id }) => id).sort()).toEqual(
      Object.values(sections)
        .flat()
        .map(({ id }) => id)
        .sort(),
    );
    for (const { box, also = [] } of places) {
      for (const one of [box, ...also]) {
        expect(one.x).toBeGreaterThanOrEqual(GROUND.x - 1e-9);
        expect(one.z).toBeGreaterThanOrEqual(GROUND.z - 1e-9);
        expect(one.x + one.width).toBeLessThanOrEqual(GROUND.x + GROUND.width + 1e-9);
        expect(one.z + one.depth).toBeLessThanOrEqual(GROUND.z + GROUND.depth + 1e-9);
      }
    }
    const touching = buildings.flatMap(({ box: a, id }, i) =>
      buildings
        .slice(i + 1)
        .filter(
          ({ box: b }) =>
            a.x + a.width > b.x + 1e-9 &&
            b.x + b.width > a.x + 1e-9 &&
            a.z + a.depth > b.z + 1e-9 &&
            b.z + b.depth > a.z + 1e-9,
        )
        .map((other) => `${id} ${other.id}`),
    );
    expect(touching).toEqual([]);
    const known = new Set(places.map(({ id }) => id));
    for (const { model, box, place } of pieces) {
      expect(place === null || known.has(place)).toBe(true);
      expect(MODELS).toHaveProperty(model);
      expect(box.width * box.height * box.depth).toBeGreaterThan(0);
    }
  });

  it('lets the sphere shine in the color of the sensor that is closest to its limit', () => {
    const glow = (...shades: number[]) =>
      models(
        { Thermometers: shades.map((shade, i) => thing(String(i), 0.5, shade)) },
        'sphereGlow',
      );
    expect(glow(0.2, 0.7, 0.4).map(({ tint }) => tint)).toEqual([0.7]);
    expect(glow()).toEqual([]);
  });

  it('lists the thermometers when somebody clicks on the sphere', () => {
    const tower = plan({ Thermometers: [thing('heat', 0.5, 0.5)] });
    const glow = tower.pieces.find(({ model }) => model === 'sphereGlow')?.box;
    const origin = {
      x: (glow?.x ?? 0) + (glow?.width ?? 0) / 2,
      y: (glow?.base ?? 0) + (glow?.height ?? 0) / 2,
      z: 0,
    };
    const hit = pickPlace(tower, { origin, direction: { x: 0, y: 0, z: -1 } });
    expect(hit?.place.id).toBe('quarter/TV Tower/Thermometers');
  });

  it('raises the column with the temperature and marks a limit that makes sense', () => {
    const column = (level: number) =>
      models({ Thermometers: [thing('heat', level, 0)] }, 'mercury')[0]?.box.height ?? 0;
    expect(column(0.8)).toBeCloseTo(2 * column(0.4));
    const marks = (critical: number) =>
      models({ Thermometers: [thing('heat', 0.5, 0, { critical })] }, 'limit').length;
    expect([85, 0, 65261].map(marks)).toEqual([1, 0, 0]);
  });

  it('tells fans from meters, and moves only what runs', () => {
    const sections = {
      Meters: [fan('a', 0.5), fan('b', 0), thing('volts', 0.5), thing('amps', 0)],
    };
    expect(models(sections, 'fan').map(({ place }) => place)).toEqual(['a', 'b']);
    expect(models(sections, 'breeze').map(({ place }) => place)).toEqual(['a']);
    expect(models(sections, 'cabinetBar').map(({ place }) => place)).toEqual(['volts']);
  });

  it('fills a battery as far as it is charged', () => {
    const filled = (level: number) =>
      models({ Power: [thing('BAT0', level, 'good')] }, 'batteryCell').length;
    expect([0, 0.01, 0.76, 1].map(filled)).toEqual([0, 1, 8, 10]);
  });

  it('lays a cable only from a charger that is plugged in', () => {
    const power = { Power: [thing('AC', null, 'good'), thing('USB', null, 'quiet')] };
    const cables = models(power, 'cable');
    expect(cables.map(({ place }) => place)).toEqual(['AC']);
    expect(cables[0]?.box.depth).toBeCloseTo(10 * METER);
  });
});
