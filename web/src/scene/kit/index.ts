import type * as THREE from 'three';

import { Building } from '../../layout/buildings';
import { WAREHOUSES, WORKS } from './brick';
import { Builder, random } from './builder';
import { HOUSES } from './house';
import { PARKS } from './park';
import type { Model } from './parts';

/** The models of each building, by stage. Those without any stay boxes with painted windows. */
const MODELS: Partial<Record<Building, readonly Model[]>> = {
  [Building.Program]: WORKS,
  [Building.Library]: WAREHOUSES,
  [Building.Text]: HOUSES,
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
