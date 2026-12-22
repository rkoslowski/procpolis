import type * as THREE from 'three';

import { Building } from '../../layout/buildings';
import { MODELS as SIZES, type LandmarkModel } from '../../layout/reichstag';
import { WAREHOUSES, WORKS } from './brick';
import { Builder, random } from './builder';
import { HOUSES } from './house';
import { KIOSKS } from './kiosk';
import { COHOUSING, OFFICES, SLABS } from './modern';
import { PARKS } from './park';
import { LANDMARKS } from './reichstag';
import type { Model } from './parts';
import { SILOS } from './silo';

/** The models of each building, by stage. Folders have none: they are the ground. */
const MODELS: Partial<Record<Building, readonly Model[]>> = {
  [Building.Program]: WORKS,
  [Building.Library]: WAREHOUSES,
  [Building.Source]: OFFICES,
  [Building.Text]: HOUSES,
  [Building.Media]: COHOUSING,
  [Building.Archive]: SILOS,
  [Building.Special]: KIOSKS,
  [Building.Unknown]: SLABS,
  [Building.Park]: PARKS,
};

export const hasModel = (building: Building): boolean => MODELS[building] !== undefined;

export interface Built {
  readonly geometry: THREE.BufferGeometry;
  readonly triangles: number;
}

/** Builds a model as a unit cube with its corner at the origin, like the boxes in CityLayout. */
export function build(building: Building, stage: number, detailed: boolean): Built {
  const model = MODELS[building]?.[stage];
  if (model === undefined) {
    throw new Error(`no model for building ${String(building)}, stage ${String(stage)}`);
  }
  const builder = new Builder(detailed);
  model.build(builder, random(building * 10 + stage));
  return { geometry: builder.geometry(model), triangles: builder.triangles };
}

/** The same for what stands in a quarter with a landmark. */
export function buildLandmark(
  model: LandmarkModel,
  detailed: boolean,
): Built & { readonly isGlass: boolean } {
  const [width, height, depth] = SIZES[model];
  const { build: make, isGlass = false } = LANDMARKS[model];
  const builder = new Builder(detailed);
  make(builder, random(width * 31 + depth));
  return {
    geometry: builder.geometry({ width, height, depth }),
    triangles: builder.triangles,
    isGlass,
  };
}
