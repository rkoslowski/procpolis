import { Box3 } from 'three';
import { describe, expect, it } from 'vitest';

import { Building, STAGES } from '../../layout/buildings';
import { AVENUES, TREE_GROUPS } from '../../layout/ground';
import { bareOf, joinedOf, shapeOf } from '../../layout/houses';
import { MODELS, type LandmarkModel } from '../../layout/civic-layout';
import { build, buildLandmark, hasModel } from './index';
import { buildSection, Style } from './section';

const kinds = Object.values(Building).filter(hasModel);

const TREES: readonly Building[] = [Building.Park, Building.Avenue];
const groupsOf = (kind: Building): number =>
  kind === Building.Park ? TREE_GROUPS : kind === Building.Avenue ? AVENUES : STAGES;

describe('the kit', () => {
  it('has models for everything but folders', () => {
    const others = Object.values(Building).filter((kind) => kind !== Building.Folder);
    expect(kinds).toEqual(others);
  });

  it.each(kinds)('fits every stage of building %i into its box', (kind) => {
    for (let stage = 0; stage < groupsOf(kind); stage++) {
      for (const detailed of [false, true]) {
        const { geometry } = build(kind, stage, detailed);
        geometry.computeBoundingBox();
        const bounds = geometry.boundingBox ?? new Box3();
        // Cornices and leaves may reach out a little, but not into the neighbor.
        for (const low of bounds.min.toArray()) {
          expect(low).toBeGreaterThan(-0.08);
        }
        for (const high of bounds.max.toArray()) {
          expect(high).toBeLessThan(1.08);
        }
        // And it is as high as the file is big, or the skyline would lie.
        expect(bounds.max.y).toBeGreaterThan(TREES.includes(kind) ? 0.7 : 0.93);
      }
    }
  });

  it.each(kinds)('keeps the simple level of building %i cheap', (kind) => {
    for (let stage = 0; stage < groupsOf(kind); stage++) {
      const simple = build(kind, stage, false).triangles;
      const detailed = build(kind, stage, true).triangles;
      expect(simple).toBeLessThan(Math.max(200, detailed / 3)); // a kiosk has little to leave out
    }
  });
});

describe('the sections of a house', () => {
  const shapes = new Set(Array.from({ length: 4096 }, (_, section) => shapeOf(section).shape));
  // Only those the layout makes: something is next to them, and a corner only counts between two neighbors.
  const possible = [...shapes].filter((shape) => {
    const has = (bit: number): boolean => (shape & (1 << bit)) !== 0;
    const corners = [0, 1, 2, 3].every((i) => !has(4 + i) || (has(i) && has((i + 1) % 4)));
    const sides = [0, 1, 2, 3].every((i) => !(has(i) && has(8 + i)));
    return shape !== 0 && corners && sides;
  });
  const sections = possible.filter((_, i) => i % 5 === 0);

  it.each([3, 5, 7, 10])(
    'fits those with %i floors onto their plot, as high as the plan says',
    (floors) => {
      for (const shape of [1, 5, 19, 255, ...sections]) {
        for (const style of [Style.Tenement, Style.Office]) {
          const section = {
            style,
            floors,
            variant: 1,
            joined: joinedOf(shape),
            bare: bareOf(shape),
          };
          const [simple, detailed] = [false, true].map((level) => buildSection(section, level));
          for (const { geometry } of [simple, detailed].flatMap((built) => built ?? [])) {
            geometry.computeBoundingBox();
            const { min, max } = geometry.boundingBox ?? new Box3();
            expect(Math.min(...min.toArray())).toBeGreaterThan(-0.05);
            expect(Math.max(...max.toArray())).toBeLessThan(1.05);
            expect(max.y).toBeGreaterThan(0.8);
          }
          expect(simple?.triangles).toBeLessThan(1600);
          expect(detailed?.triangles).toBeLessThan(32_000);
        }
      }
    },
  );
});

describe('the landmarks', () => {
  it('has no two models with the same name', () => {
    // They are merged into one table, where the second one would replace the first.
    const plans = import.meta.glob<{ MODELS?: object }>(
      ['../../layout/*.ts', '!../../layout/*.test.ts'],
      { eager: true },
    );
    const names = Object.entries(plans).flatMap(([path, { MODELS: own }]) =>
      own === undefined || path.endsWith('/civic-layout.ts') ? [] : Object.keys(own),
    );
    expect(names.length).toBeGreaterThan(100);
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  });

  it.each(Object.keys(MODELS) as LandmarkModel[])('fits %s into its box', (model) => {
    for (const detailed of [false, true]) {
      const { geometry, triangles } = buildLandmark(model, detailed);
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox ?? new Box3();
      expect(Math.min(...min.toArray())).toBeGreaterThan(-0.08);
      expect(Math.max(...max.toArray())).toBeLessThan(1.08);
      expect(triangles).toBeGreaterThan(0);
      expect(triangles).toBeLessThan(250_000);
    }
  });
});
