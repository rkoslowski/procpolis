import type * as THREE from 'three';

import { Building } from '../../layout/buildings';
import { MODELS as SIZES, type LandmarkModel } from '../../layout/civic-layout';
import { WAREHOUSES, WORKS } from './brick';
import { Builder, random } from './builder';
import { LANDMARKS as CENTER } from './center';
import { LANDMARKS as FIRE_STATION } from './fire-station';
import { LANDMARKS as GASOMETER } from './gasometer';
import { HOUSES } from './house';
import { KIOSKS } from './kiosk';
import { COHOUSING, OFFICES, SLABS } from './modern';
import { AVENUES, PARKS } from './park';
import type { LandmarkBuild, Model } from './parts';
import { LANDMARKS as WESTHAFEN } from './westhafen';
import { LANDMARKS as TACHELES } from './tacheles';
import { LANDMARKS as ROUNDHOUSE } from './roundhouse';
import { LANDMARKS as RAILWAY_WORKS } from './railway-works';
import { LANDMARKS as TERMINAL } from './container-terminal';
import { LANDMARKS as BRANDENBURG_GATE } from './brandenburg-gate';
import { LANDMARKS as ROTES_RATHAUS } from './rotes-rathaus';
import { LANDMARKS as POTSDAMER_PLATZ } from './potsdamer-platz';
import { LANDMARKS as POWER_STATION } from './power-station';
import { LANDMARKS as REICHSTAG } from './reichstag';
import { SILOS } from './silo';
import { LANDMARKS as TV_TOWER } from './tv-tower';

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
  [Building.Avenue]: AVENUES,
};

const LANDMARKS: Readonly<Record<LandmarkModel, LandmarkBuild>> = {
  ...CENTER,
  ...REICHSTAG,
  ...POWER_STATION,
  ...GASOMETER,
  ...TV_TOWER,
  ...FIRE_STATION,
  ...ROTES_RATHAUS,
  ...POTSDAMER_PLATZ,
  ...BRANDENBURG_GATE,
  ...TERMINAL,
  ...RAILWAY_WORKS,
  ...ROUNDHOUSE,
  ...TACHELES,
  ...WESTHAFEN,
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
): Built & Pick<LandmarkBuild, 'made'> {
  const [width, height, depth] = SIZES[model];
  const { build: make, made } = LANDMARKS[model];
  const builder = new Builder(detailed);
  make(builder, random(width * 31 + depth));
  return {
    geometry: builder.geometry({ width, height, depth }),
    triangles: builder.triangles,
    ...(made && { made }),
  };
}
