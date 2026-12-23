import { describe, expect, it } from 'vitest';

import { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';
import { MODELS, pickPlace, type LandmarkModel } from './civic-layout';
import { placePowerStation } from './power-station';
import { building, type Building, type GroupedFact, type Quarter, type Shade } from './quarter';
import { plotOf } from './landmark-testing';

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
const thing = (
  id: string,
  more: { level?: number; height?: number; shade?: Shade; facts?: GroupedFact[] } = {},
): Building => building({ id, name: id, summary: '', height: 0.5, shade: 0, facts: [], ...more });

const thread = (i: number, core: number, level = 0.5, chip = 0): Building =>
  thing(`cpu/cpu${String(i)}`, { level, facts: factsOf('processors', { core, package: chip }) });
/** Card 1 is a real one, the others only pass on pictures. */
const card = (i: number, level?: number, used = 0): Building =>
  thing(`gpus/card${String(i)}`, {
    ...(level !== undefined && { level }),
    facts: factsOf('gpus', { memory: 100, 'memory used': used, ...(i === 1 && { device: 1 }) }),
  });
const plan = (sections: Readonly<Record<string, readonly Building[]>>) => {
  const quarter: Quarter = {
    name: 'Power station',
    about: '',
    summary: '',
    sections: Object.entries(sections).map(([name, buildings]) => ({ name, buildings })),
  };
  return placePowerStation(quarter, GROUND);
};
const count = (sections: Parameters<typeof plan>[0], model: LandmarkModel): number =>
  plan(sections).pieces.filter((piece) => piece.model === model).length;

describe('placePowerStation', () => {
  it.each([1, 2, 6, 16, 128])('has a place on its ground for %i processors and the rest', (n) => {
    const ids = Array.from({ length: n }, (_, i) => i);
    const sections = {
      Processors: ids.map((i) => thread(i, Math.floor(i / 2))),
      // One more than there are processors: it still has to be somewhere.
      Queues: [...ids, n].map((i) => thing(`run queues/cpu${String(i)}`)),
      Cinema: [1, 2, 3].map((i) => card(i, 1)),
      'Control room': ['load/', 'pressure/cpu', 'pressure/io', 'energy/a', 'energy/b', 'new'].map(
        (id) => thing(id),
      ),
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
    const boxes = buildings.flatMap(({ box, also = [] }) => [box, ...also]);
    const touching = boxes.flatMap((a, i) =>
      boxes
        .slice(i + 1)
        .filter(
          (b) =>
            a.x + a.width > b.x + 1e-9 &&
            b.x + b.width > a.x + 1e-9 &&
            a.z + a.depth > b.z + 1e-9 &&
            b.z + b.depth > a.z + 1e-9,
        ),
    );
    expect(touching).toEqual([]);
    const known = new Set(places.map(({ id }) => id));
    for (const { model, box, place } of pieces) {
      expect(place === null || known.has(place)).toBe(true);
      expect(MODELS).toHaveProperty(model);
      expect(box.width * box.height * box.depth).toBeGreaterThan(0);
    }
  });

  it('builds a tower per core, also if two chips number their cores alike', () => {
    expect(count({ Processors: [thread(0, 0), thread(1, 0), thread(2, 1)] }, 'coolingTower')).toBe(
      2,
    );
    expect(count({ Processors: [thread(0, 0), thread(1, 0, 0.5, 1)] }, 'coolingTower')).toBe(2);
    expect(count({ Processors: [thing('cpu/cpu0'), thing('cpu/cpu1')] }, 'coolingTower')).toBe(2);
  });

  it('lets steam rise and lights windows as far as a processor is busy', () => {
    const at = (level: number) => ({ Processors: [thread(0, 0, level)] });
    expect([0, 0.03, 0.5, 1].map((level) => count(at(level), 'hallLight'))).toEqual([0, 1, 2, 4]);
    expect(count(at(0), 'steam')).toBe(0);
    const heightAt = (level: number) =>
      plan(at(level)).pieces.find(({ model }) => model === 'steam')?.box.height ?? 0;
    expect(heightAt(1)).toBeGreaterThan(heightAt(0.3));
  });

  it('turns the turbine with the clock rate, unless the processor has nothing to do', () => {
    const pace = (level: number, frequency: number) =>
      plan({
        Processors: [thing('cpu/cpu0', { level, facts: factsOf('cpu', { frequency }) })],
      }).pieces.find(({ model }) => model === 'rotor')?.move?.pace;
    expect(pace(0, 4e9)).toBe(0);
    expect(pace(0.5, 4e9)).toBeCloseTo(0.8);
    expect(pace(0.5, 2e9)).toBeCloseTo(0.4);
  });

  it('lines up wagons only where somebody waits', () => {
    const queue = (shade: Shade, height: number) => ({
      Processors: [thread(0, 0)],
      Queues: [thing('run queues/cpu0', { shade, height })],
    });
    expect(count(queue('quiet', 0.03), 'wagon')).toBe(0);
    expect(count(queue(0.1, 0.1), 'wagon')).toBe(1);
    expect(count(queue(1, 1), 'wagon')).toBe(4);
  });

  it('shows how busy a graphics card is at the front, and its memory on the posters', () => {
    const at = (level: number | undefined, used: number) => ({ Cinema: [card(1, level, used)] });
    const posters = (used: number) =>
      plan(at(1, used)).pieces.filter(({ model }) => model.startsWith('poster')).length;
    expect([0, 0.5, 1].map((level) => count(at(level, 0), 'foyerLight'))).toEqual([0, 6, 12]);
    expect(count(at(undefined, 0), 'foyerLight')).toBe(0);
    expect([0, 50, 100].map(posters)).toEqual([0, 6, 12]);
  });

  it('gives a card without a GPU of its own a screen in the open', () => {
    const { pieces } = plan({ Cinema: [card(0), card(1, 1), card(2)] });
    const at = (model: string) => pieces.filter((one) => one.model === model);
    expect(at('openAir').map(({ place }) => place)).toEqual(['gpus/card0', 'gpus/card2']);
    expect(at('cinema').map(({ place }) => place)).toEqual(['gpus/card1']);
  });

  it('finds the processor when somebody clicks on its half of the cooling tower', () => {
    const processors = plan({ Processors: [thread(0, 0), thread(1, 0)] });
    const tower = processors.pieces.find(({ model }) => model === 'coolingTower')?.box;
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

  it('turns a bar of the load red when more want to run than there are processors', () => {
    const tints = plan({
      Processors: [thread(0, 0), thread(1, 0)],
      'Control room': [
        thing('load/', {
          facts: factsOf('load', { 'load 1 min': 3, 'load 5 min': 1, 'load 15 min': 0 }),
        }),
      ],
    })
      .pieces.filter(({ model }) => model === 'loadBar')
      .map(({ tint }) => tint);
    expect(tints).toEqual(['alarm', 'light']);
  });
});
