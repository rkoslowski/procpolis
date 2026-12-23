import { describe, expect, it } from 'vitest';

import { MODELS, placeReichstag } from './reichstag';
import { building, type Building, type Quarter, type Shade } from './quarter';
import { plotOf } from './landmark-testing';

const GROUND = plotOf('Reichstag');

const many = (name: string, count: number, shade: Shade = 'good') => ({
  name,
  buildings: Array.from({ length: count }, (_, i): Building =>
    building({
      id: `${name}/${String(i)}`,
      name: String(i),
      height: (i % 10) / 10,
      summary: '',
      facts: [],
      shade,
    }),
  ),
});
const quarter = (...sections: Quarter['sections'][number][]): Quarter => ({
  name: 'Reichstag',
  about: '',
  summary: '',
  sections,
});
const plan = (...sections: Quarter['sections'][number][]) =>
  placeReichstag(quarter(...sections), GROUND);

describe('placeReichstag', () => {
  it('has a place on its ground for everything, however much there is', () => {
    const crowded = [
      many('Flags', 90),
      many('Doors', 14),
      many('Modules', 700, 'plain'),
      many('Kernel', 1),
      many('Entrance checks', 25),
      many('Dome', 40),
      many('Repairs', 6),
      many('eBPF programs', 30),
      many('Staff', 1),
      many('Audit office', 60),
      many('Refusals', 200),
      many('Something new', 5),
    ];
    const { places, pieces } = plan(...crowded);
    const buildings = places.filter((place) => place.building !== null);
    expect(new Set(buildings.map(({ id }) => id)).size).toBe(
      crowded.reduce((sum, section) => sum + section.buildings.length, 0),
    );
    const { x, z, width, depth } = GROUND;
    for (const { box, also = [] } of places) {
      for (const one of [box, ...also]) {
        expect(one.x).toBeGreaterThanOrEqual(x - 1e-9);
        expect(one.z).toBeGreaterThanOrEqual(z - 1e-9);
        expect(one.x + one.width).toBeLessThanOrEqual(x + width + 1e-9);
        expect(one.z + one.depth).toBeLessThanOrEqual(z + depth + 1e-9);
      }
    }
    const known = new Set(places.map(({ id }) => id));
    for (const { model, box, place } of pieces) {
      expect(place === null || known.has(place)).toBe(true);
      expect(MODELS).toHaveProperty(model);
      expect(box.width * box.height * box.depth).toBeGreaterThan(0);
    }
    const boxes = buildings.map(({ box }) => box);
    const touching = boxes.flatMap((a, i) =>
      boxes
        .slice(i + 1)
        .filter(
          (b) =>
            a.x + a.width > b.x + 1e-9 &&
            b.x + b.width > a.x + 1e-9 &&
            a.z + a.depth > b.z + 1e-9 &&
            b.z + b.depth > a.z + 1e-9 &&
            a.base + a.height > b.base + 1e-9 &&
            b.base + b.height > a.base + 1e-9,
        ),
    );
    expect(touching).toEqual([]);
  });

  it('says by the flag whether a protection holds', () => {
    const modelOf = (shade: Shade) =>
      plan(many('Flags', 1, shade)).pieces.find(({ place }) => place === 'Flags/0')?.model;
    expect((['good', 'weak', 'info'] as const).map(modelOf)).toEqual(['flag', 'halfFlag', 'pole']);
  });

  it('darkens the pane of a hole that is open', () => {
    const { pieces } = plan(many('Dome', 1, 'weak'));
    expect(pieces.filter(({ model }) => model === 'darkPane')).toHaveLength(1);
    expect(pieces.filter(({ model }) => model === 'pane')).toHaveLength(23);
  });

  it('lights the cone red while the kernel writes errors', () => {
    const cone = (shade: Shade) =>
      plan(many('Kernel', 1, shade)).pieces.find(({ model }) => model === 'cone');
    expect(cone('good')?.lit).toBeUndefined();
    expect(cone('weak')).toMatchObject({ tint: 'alarm', lit: true });
  });
});
