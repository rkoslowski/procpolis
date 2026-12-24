import * as THREE from 'three';

import { STAGES, type Building } from '../../layout/buildings';
import { bareOf, joinedOf } from '../../layout/houses';
import { build, type Built } from './index';
import { buildSection, type Style } from './section';

// Every model near the camera has a number that says all about it. So a worker can build it from the number
// alone, and send it back as plain arrays (ADR 0038). No DOM here.

/** Numbers of models from here on are sections of a house. */
const SECTIONS = 1 << 19;

/** The number of the model of a file or a plot with trees. */
export const modelOf = (building: Building, stage: number): number => building * STAGES + stage;

/** The number of the model of a section: its shape in 12 bits, then the variant, the floors and the style. */
export const sectionOf = (shape: number, variant: number, floors: number, style: Style): number =>
  SECTIONS | shape | (variant << 12) | (floors << 14) | (style << 18);

/** Builds the model with this number. */
export function buildModel(model: number, detailed: boolean): Built {
  if (model < SECTIONS) {
    return build(Math.floor(model / STAGES) as Building, model % STAGES, detailed);
  }
  return buildSection(
    {
      joined: joinedOf(model),
      bare: bareOf(model),
      variant: (model >> 12) & 3,
      floors: (model >> 14) & 15,
      style: ((model >> 18) & 1) as Style,
    },
    detailed,
  );
}

/** How high the edge of the roof is, compared with the whole building: the highest point at a corner. */
function eavesOf(geometry: THREE.BufferGeometry): number {
  const at = geometry.getAttribute('position');
  const isOutside = (share: number): boolean => Math.abs(share - 0.5) > 0.36;
  let eaves = 0;
  for (let i = 0; i < at.count; i++) {
    if (isOutside(at.getX(i)) && isOutside(at.getZ(i))) {
      eaves = Math.max(eaves, at.getY(i));
    }
  }
  return eaves > 0 ? Math.min(1, eaves) : 1;
}

/** What to build. */
export interface Order {
  readonly model: number;
  readonly detailed: boolean;
}

/** A finished model as plain arrays, which move to another thread without being copied. */
export interface Parcel extends Order {
  readonly triangles: number;
  readonly eaves: number;
  readonly attributes: readonly {
    readonly name: string;
    readonly array: Float32Array<ArrayBuffer>;
    readonly size: number;
  }[];
  readonly index: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
}

export function pack(order: Order): Parcel {
  const { geometry, triangles } = buildModel(order.model, order.detailed);
  return {
    ...order,
    triangles,
    eaves: eavesOf(geometry),
    attributes: Object.entries(geometry.attributes).map(([name, { array, itemSize }]) => ({
      name,
      array: array as Float32Array<ArrayBuffer>,
      size: itemSize,
    })),
    index: geometry.index?.array as Parcel['index'],
  };
}

export function unpack({ attributes, index, triangles }: Parcel): Built {
  const geometry = new THREE.BufferGeometry();
  for (const { name, array, size } of attributes) {
    geometry.setAttribute(name, new THREE.BufferAttribute(array, size));
  }
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return { geometry, triangles };
}
