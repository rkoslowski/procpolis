import { expect } from 'vitest';

import { PLOTS } from './center';
import { MODELS, type CivicPlan, type LandmarkModel, type Piece } from './civic-layout';
import { building, type Building, type GroupedFact, type Quarter } from './quarter';
import type { Box, Rect } from './treemap';
import { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';

// Tools for the tests of the quarters with a landmark.

type Sections = Readonly<Record<string, readonly Building[]>>;

export function plotOf(name: string): Rect {
  const plot = PLOTS[name];
  if (plot === undefined) {
    throw new Error(`no plot for ${name}`);
  }
  return plot;
}

export const factsOf = (values: Readonly<Record<string, number | string>>): GroupedFact[] =>
  Object.entries(values).map(([key, value]) => ({
    group: 'test',
    item: '',
    key,
    value,
    unit: FactUnit.None,
    counter: false,
  }));

export const thing = (id: string, more: Partial<Building> = {}): Building =>
  building({ id, name: id, summary: '', height: 0.5, facts: [], ...more });

export const many = (id: string, count: number, more: Partial<Building> = {}): Building[] =>
  Array.from({ length: count }, (_, i) => thing(`${id}/${String(i)}`, more));

export const quarterOf = (sections: Sections): Quarter => ({
  name: 'Test',
  about: '',
  summary: '',
  sections: Object.entries(sections).map(([name, buildings]) => ({ name, buildings })),
});

export const modelsIn = (plan: CivicPlan, ...models: LandmarkModel[]): Piece[] =>
  plan.pieces.filter(({ model }) => models.includes(model));

const flat = (buildings: readonly Building[]): Building[] =>
  buildings.flatMap((one) => [one, ...flat(one.inside ?? [])]);

const touch = (a: Box, b: Box): boolean =>
  a.x + a.width > b.x + 1e-9 &&
  b.x + b.width > a.x + 1e-9 &&
  a.z + a.depth > b.z + 1e-9 &&
  b.z + b.depth > a.z + 1e-9 &&
  a.base + a.height > b.base + 1e-9 &&
  b.base + b.height > a.base + 1e-9;

/** Everything has one place, on its ground and apart from the others, and all models exist. */
export function expectSound({ places, pieces }: CivicPlan, ground: Rect, sections: Sections): void {
  const buildings = places.filter((place) => place.building !== null);
  const ids = buildings.map(({ id }) => id);
  expect(ids.length).toBe(new Set(ids).size);
  // Those without a place become details, see placeQuarters.
  const all = new Set(flat(Object.values(sections).flat()).map(({ id }) => id));
  expect(ids.filter((id) => !all.has(id))).toEqual([]);
  for (const { box, also = [] } of places) {
    for (const one of [box, ...also]) {
      expect(one.width * one.depth * one.height).toBeGreaterThan(0);
      expect(one.x).toBeGreaterThanOrEqual(ground.x - 1e-9);
      expect(one.z).toBeGreaterThanOrEqual(ground.z - 1e-9);
      expect(one.x + one.width).toBeLessThanOrEqual(ground.x + ground.width + 1e-9);
      expect(one.z + one.depth).toBeLessThanOrEqual(ground.z + ground.depth + 1e-9);
    }
  }
  const touching = buildings.flatMap((a, i) =>
    buildings.slice(i + 1).flatMap((b) => (touch(a.box, b.box) ? [`${a.id} ${b.id}`] : [])),
  );
  expect(touching).toEqual([]);
  const known = new Set(places.map(({ id }) => id));
  for (const { model, box, place } of pieces) {
    expect(place === null || known.has(place)).toBe(true);
    expect(MODELS).toHaveProperty(model);
    expect(box.width * box.height * box.depth).toBeGreaterThan(0);
  }
}
