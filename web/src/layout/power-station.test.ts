import { describe, expect, it } from 'vitest';

import { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';
import { pickPlace, type LandmarkModel } from './civic-layout';
import { expectSound, modelsIn, plotOf, quarterOf, thing } from './landmark-testing';
import { placePowerStation } from './power-station';
import type { Building, GroupedFact } from './quarter';

const GROUND = plotOf('Power station');

const factsOf = (group: string, values: Readonly<Record<string, number>>): GroupedFact[] =>
  Object.entries(values).map(([key, value]) => ({
    group,
    item: '',
    key,
    value,
    unit: FactUnit.None,
    counter: false,
  }));
const thread = (i: number, core: number, level = 0.5, chip = 0): Building =>
  thing(`cpu/cpu${String(i)}`, { level, facts: factsOf('processors', { core, package: chip }) });
const card = (i: number, level: number | null): Building =>
  thing(`gpus/card${String(i)}`, { level, facts: factsOf('gpus', { device: 1 }) });
type Sections = Readonly<Record<string, readonly Building[]>>;
const plan = (sections: Sections) => placePowerStation(quarterOf(sections), GROUND);
const count = (sections: Sections, model: LandmarkModel): number =>
  modelsIn(plan(sections), model).length;

describe('placePowerStation', () => {
  it.each([1, 2, 6, 16, 128, 512])('has a place on its ground for %i processors', (n) => {
    const sections = {
      Processors: Array.from({ length: n }, (_, i) => thread(i, Math.floor(i / 2))),
      Substation: ['a', 'b', 'c', 'd'].slice(0, n).map((id) => thing(id, { shade: 0.5 })),
      Battery: [
        ...['BAT0', 'BAT1', 'mouse'].slice(0, n).map((id) => thing(id, { level: 1 })),
        ...['AC', 'USB'].map((id) => thing(id, { shade: 'good' })),
      ],
      'Solar field': [1, 2, 3, 4].slice(0, n).map((i) => card(i, 1)),
      Queues: [thing('run queues/cpu0')],
    };
    const { places, pieces } = plan(sections);
    // One that stands for several is not in any section.
    const known = places.filter(({ id }) => !id.endsWith(' and more'));
    const models = pieces.filter((piece) => piece.place?.endsWith(' and more') !== true);
    expectSound({ places: known, pieces: models }, GROUND, sections);
  });

  it('builds a tower per core, also if two chips number their cores alike', () => {
    expect(count({ Processors: [thread(0, 0), thread(1, 0), thread(2, 1)] }, 'coolingTower')).toBe(
      2,
    );
    expect(count({ Processors: [thread(0, 0), thread(1, 0, 0.5, 1)] }, 'coolingTower')).toBe(2);
    expect(count({ Processors: [thing('cpu/cpu0'), thing('cpu/cpu1')] }, 'coolingTower')).toBe(2);
  });

  it('lets a tower stand for several cores when there are more than sixteen', () => {
    const many = plan({
      Processors: Array.from({ length: 128 }, (_, i) => thread(i, Math.floor(i / 2))),
    });
    expect(modelsIn(many, 'coolingTower')).toHaveLength(16);
    const names = many.places.flatMap(({ building }) => building?.summary ?? []);
    expect(new Set(names)).toEqual(new Set(['8 together']));
  });

  it('lets steam rise and lights windows as far as a processor is busy', () => {
    const at = (level: number) => ({ Processors: [thread(0, 0, level)] });
    expect([0, 0.03, 0.5, 1].map((level) => count(at(level), 'hallLight'))).toEqual([0, 1, 2, 4]);
    expect(count(at(0), 'steam')).toBe(0);
    const heightAt = (level: number) => modelsIn(plan(at(level)), 'steam')[0]?.box.height ?? 0;
    expect(heightAt(1)).toBeGreaterThan(heightAt(0.3));
  });

  it('turns the turbine with the clock rate, unless the processor has nothing to do', () => {
    const pace = (level: number, frequency: number) =>
      modelsIn(
        plan({ Processors: [thing('cpu/cpu0', { level, facts: factsOf('cpu', { frequency }) })] }),
        'rotor',
      )[0]?.move?.pace;
    expect(pace(0, 4e9)).toBe(0);
    expect(pace(0.5, 4e9)).toBeCloseTo(0.8);
    expect(pace(0.5, 2e9)).toBeCloseTo(0.4);
  });

  it('colors the lines by the meter that shows the most, and leaves them dark without one', () => {
    const tints = (...shades: (number | 'quiet')[]) =>
      modelsIn(
        plan({ Substation: shades.map((shade, i) => thing(String(i), { shade })) }),
        'wires',
      ).map(({ tint }) => tint);
    expect(tints(0.2, 0.7)).toEqual([0.7, 0.7, 0.7]);
    expect(tints('quiet')).toEqual([undefined, undefined, undefined]);
    expect(tints()).toEqual([]);
  });

  it('lights one container per tenth of the charge', () => {
    const lit = (level: number) =>
      count({ Battery: [thing('BAT0', { level, shade: 'good' })] }, 'batteryLight');
    expect([0, 0.01, 0.76, 1].map(lit)).toEqual([0, 1, 8, 10]);
  });

  it('has one post, that of the charger that is plugged in', () => {
    const { pieces } = plan({
      Battery: [thing('USB', { shade: 'quiet' }), thing('AC', { shade: 'good' })],
    });
    expect(pieces.flatMap(({ model, place }) => (place === null ? [] : [[model, place]]))).toEqual([
      ['charger', 'AC'],
      ['chargerLight', 'AC'],
    ]);
  });

  it('lights solar panels as far as the graphics card is busy, and none if it does not say', () => {
    const lit = (level: number | null) => count({ 'Solar field': [card(1, level)] }, 'solarLight');
    expect([0, 0.5, 1, null].map(lit)).toEqual([0, 10, 20, 0]);
    // A dock that only passes on pictures has none.
    expect(count({ 'Solar field': [thing('gpus/card0')] }, 'solarPanel')).toBe(0);
  });

  it('finds the processor when somebody clicks on its half of the cooling tower', () => {
    const processors = plan({ Processors: [thread(0, 0), thread(1, 0)] });
    const tower = modelsIn(processors, 'coolingTower')[0]?.box;
    const at = (share: number) =>
      pickPlace(processors, {
        origin: {
          x: (tower?.x ?? 0) + share * (tower?.width ?? 0),
          y: 500,
          z: (tower?.z ?? 0) + (tower?.depth ?? 0) / 2,
        },
        direction: { x: 0, y: -1, z: 0 },
      })?.place.id;
    expect([0.4, 0.6].map(at)).toEqual(['cpu/cpu0', 'cpu/cpu1']);
  });
});
