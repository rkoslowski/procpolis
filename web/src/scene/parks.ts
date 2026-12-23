import * as THREE from 'three';

import { Building } from '../layout/buildings';
import { parkOn, RING_REACH, SHORE_REACH, TREE_GROUPS, treesOn, type Park } from '../layout/parks';
import type { CityLayout, Rect, Vacant } from '../layout/treemap';
import { FAR_WALLS } from './kit/material';
import { farTrees, PARK_HEIGHT } from './kit/park';

/** How high each layer lies above the slab of its folder, or they would flicker. */
const LAYERS = { lawn: 0.06, path: 0.09, shore: 0.12, water: 0.15 } as const;
/** Free cells that get trees which can be seen from far away. In a city with more, some lawns stay empty. */
const FAR_TREES = 40_000;

/** What lies on the ground of a folder at `base`. */
type Patch = Rect & { readonly base: number };

/** A pond isn't a circle. Fills the unit square around the origin, in x and z. */
function pondShape(): THREE.BufferGeometry {
  const shape = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
  const at = shape.getAttribute('position');
  for (let i = 1; i < at.count; i++) {
    const a = Math.atan2(at.getZ(i), at.getX(i));
    const r = 0.5 * (0.87 + 0.08 * Math.sin(2 * a + 1) + 0.05 * Math.sin(3 * a));
    at.setXYZ(i, Math.cos(a) * r, 0, Math.sin(a) * r);
  }
  return shape;
}

/** Flat things of one kind. The later its layer, the more it is pulled to the front. */
class Layer {
  mesh: THREE.InstancedMesh | null = null;
  private readonly matrix = new THREE.Matrix4();

  constructor(
    private readonly group: THREE.Group,
    private readonly shape: THREE.BufferGeometry,
    private readonly material: THREE.Material,
    private readonly dress: (geometry: THREE.BufferGeometry, capacity: number) => void = () => {
      // Most have the same color everywhere.
    },
  ) {}

  /** Writes `count` instances, each with the matrix that `write` gives. */
  show(count: number, write: (matrix: THREE.Matrix4, i: number) => void): void {
    if (this.mesh === null || count > this.mesh.instanceMatrix.count) {
      if (this.mesh !== null) {
        this.group.remove(this.mesh);
        this.mesh.dispose();
        this.mesh.geometry.dispose();
      }
      const capacity = Math.ceil(count * 1.25);
      const geometry = this.shape.clone();
      this.dress(geometry, capacity);
      this.mesh = new THREE.InstancedMesh(geometry, this.material, capacity);
      this.mesh.frustumCulled = false; // they lie all over the city
      this.mesh.receiveShadow = true;
      this.group.add(this.mesh);
    }
    const { mesh, matrix } = this;
    for (let i = 0; i < count; i++) {
      write(matrix, i);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.count = count;
    mesh.visible = count > 0;
    mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Colors by vertex, and gone where Models shows real trees. */
function farMaterial(near: { readonly value: THREE.Vector2 }): THREE.Material {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.near = near;
    shader.vertexShader = `uniform vec2 near;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
float away = distance(cameraPosition, (modelMatrix * instanceMatrix * vec4(0.5, 0.0, 0.5, 1.0)).xyz);
if (away < min(near.x * instanceMatrix[1][1], near.y)) transformed *= 0.0;`,
    );
  };
  return material;
}

/**
 * The free ground of all folders: lawns, the paths and ponds of the largest, and trees from far away. Models draws
 * the trees nearby.
 *
 * shortcut: every change of free ground writes everything here again. If that ever shows in a large city, give
 * each folder its own places in the buffers.
 */
export class Parks {
  readonly group = new THREE.Group();
  private readonly lawns: Layer;
  private readonly paths: Layer;
  /** From the outside in: the path around the pond, its shore, the water. */
  private readonly rings: readonly (readonly [Layer, reach: number, height: number])[];
  private readonly trees: readonly Layer[];
  /** Up to which distance Models shows trees: per unit of their height, and at all. */
  private readonly near = { value: new THREE.Vector2() };

  /** `box` is the unit cube of City, `material` its material. */
  constructor(box: THREE.BufferGeometry, material: THREE.Material) {
    const { group } = this;
    const flat = (color: string, order: number): THREE.MeshLambertMaterial =>
      new THREE.MeshLambertMaterial({ color, ...pulled(order) });
    const sand = flat('#b3a283', 1);
    const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0.5);
    const pond = pondShape();
    const green = new THREE.Color(FAR_WALLS[Building.Park]);
    this.lawns = new Layer(group, box, material, (geometry, capacity) => {
      const looks = new Uint8Array(capacity).fill(Building.Park);
      geometry.setAttribute('look', new THREE.InstancedBufferAttribute(looks, 1));
    });
    this.paths = new Layer(group, plane, sand);
    const water = new THREE.MeshStandardMaterial({
      color: '#2d4b57',
      roughness: 0.4,
      ...pulled(3),
    });
    this.rings = [
      [new Layer(group, pond, sand), RING_REACH, LAYERS.path],
      [new Layer(group, pond, flat(`#${green.getHexString()}`, 2)), SHORE_REACH, LAYERS.shore],
      [new Layer(group, pond, water), 1, LAYERS.water],
    ];
    const far = farMaterial(this.near);
    this.trees = Array.from({ length: TREE_GROUPS }, (_, i) => new Layer(group, farTrees(i), far));
  }

  show(layout: CityLayout): void {
    const lawns: Patch[] = [];
    const paths: Patch[] = [];
    const ponds: Patch[] = [];
    const parks: (readonly [Vacant, Park])[] = [];
    let free = 0;
    for (const vacant of layout.vacant.values()) {
      const park = parkOn(vacant);
      const { base } = vacant;
      for (const lawn of park.lawns) {
        lawns.push({ ...lawn, base });
      }
      for (const path of park.paths) {
        paths.push({ ...path, base });
      }
      if (park.pond !== null) {
        ponds.push({ ...park.pond, base });
      }
      free += vacant.to - vacant.from;
      parks.push([vacant, park]);
    }

    this.lawns.show(lawns.length, (matrix, i) => {
      const { x, z, width, depth, base } = lawns[i] ?? NOTHING;
      matrix.makeScale(width, LAYERS.lawn, depth).setPosition(x, base, z);
    });
    this.paint(lawns.length);
    this.paths.show(paths.length, (matrix, i) => {
      const { x, z, width, depth, base } = paths[i] ?? NOTHING;
      matrix.makeScale(width, 1, depth).setPosition(x, base + LAYERS.path, z);
    });
    for (const [layer, reach, height] of this.rings) {
      layer.show(ponds.length, (matrix, i) => {
        const { x, z, width, depth, base } = ponds[i] ?? NOTHING;
        matrix
          .makeScale(width * reach, 1, depth * reach)
          .setPosition(x + width / 2, base + height, z + depth / 2);
      });
    }
    this.plant(parks, Math.min(1, FAR_TREES / Math.max(1, free)));
  }

  /** Tells how far Models got: trees taller than so many units per unit of distance are its own, up to `reach`. */
  leave(perHeight: number, reach: number): void {
    this.near.value.set(perHeight, reach);
  }

  /** The lawns share the material of the houses, which takes its color from each instance. */
  private paint(count: number): void {
    const { mesh } = this.lawns;
    if (mesh === null || (mesh.instanceColor?.count ?? 0) >= count) {
      return;
    }
    const capacity = mesh.instanceMatrix.count;
    const green = new THREE.Color(FAR_WALLS[Building.Park]);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    for (let i = 0; i < capacity; i++) {
      green.toArray(mesh.instanceColor.array, i * 3);
    }
  }

  private plant(parks: readonly (readonly [Vacant, Park])[], share: number): void {
    const spots = this.trees.map((): number[] => []);
    let left = 0;
    for (const [vacant, park] of parks) {
      const { x, z, base, cellWidth, cellDepth, columns, from, to } = vacant;
      const height = Math.min(cellWidth, cellDepth) * PARK_HEIGHT;
      for (let cell = from; cell < to; cell++) {
        left += share;
        if (left < 1) {
          continue;
        }
        left -= 1;
        const group = treesOn(vacant, park, cell);
        if (group !== null) {
          spots[group]?.push(
            x + (cell % columns) * cellWidth,
            base,
            z + Math.floor(cell / columns) * cellDepth,
            cellWidth,
            height,
            cellDepth,
          );
        }
      }
    }
    this.trees.forEach((layer, group) => {
      const all = spots[group] ?? [];
      const at = (i: number): number => all[i] ?? 0;
      layer.show(all.length / 6, (matrix, i) => {
        const k = i * 6;
        matrix.makeScale(at(k + 3), at(k + 4), at(k + 5)).setPosition(at(k), at(k + 1), at(k + 2));
      });
    });
  }
}

const NOTHING: Patch = { x: 0, z: 0, width: 0, depth: 0, base: 0 };

/** What lies flat on something else: the higher the order, the more it wins where depths are about equal. */
export const pulled = (order: number): THREE.MaterialParameters => ({
  polygonOffset: true,
  polygonOffsetFactor: -order,
  polygonOffsetUnits: -4 * order,
});
