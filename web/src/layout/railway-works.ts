import type { CivicPlan } from './civic-layout';
import { METER, PLINTH, planOn, type Size } from './landmark';
import type { Quarter } from './quarter';
import type { Rect } from './treemap';

// The old railway works in Friedrichshain, the RAW (ADR 0035, docs/visual-design.md): one brick hall for all devices of
// the computer, which are in the info panel. scene/kit/railway-works.ts builds the models. In meters, see landmark.ts.
// Pure TypeScript, no DOM and no Three.js.

/** The models, with their width, height and depth. */
export const MODELS = {
  worksSite: [112, 14, 80],
  worksHall: [96, 24, 52],
} as const satisfies Record<string, Size>;

export function placeRailwayWorks(quarter: Quarter, ground: Rect): CivicPlan {
  const { plan, around, put, stands } = planOn(quarter, ground, MODELS);
  put('worksSite', null, [0, -PLINTH, -ground.depth / METER / 2]);
  const [wide, high, deep] = MODELS.worksHall;
  put('worksHall', null, [0, 0, -48]);
  stands(around(0, -48, wide, [0, high], deep));
  return plan;
}
