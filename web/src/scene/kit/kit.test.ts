import { Box3 } from 'three';
import { describe, expect, it } from 'vitest';

import { Building, STAGES } from '../../layout/buildings';
import { AVENUES, TREE_GROUPS } from '../../layout/ground';
import { MODELS, type LandmarkModel } from '../../layout/civic-layout';
import { build, buildLandmark, hasModel } from './index';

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
