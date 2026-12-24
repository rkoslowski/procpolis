import * as THREE from 'three';

import type { CityLayout } from '../layout/districts';
import { CELL, FLOOR } from '../layout/plots';
import { AVENUES, pondsOn, TREE_GROUPS, treesOn, type Trees } from '../layout/ground';
import { Pace, type Work } from '../layout/work';
import { farTrees, PARK_HEIGHT } from './kit/park';

/** How high each layer lies above the ground, or they would flicker. */
const LAYERS = { path: 0.03, shore: 0.06, water: 0.09 } as const;
/** How wide a pond is. */
const POND = 2.6 * CELL;
/** How far the pond, its shore and the path around it reach, compared with the pond alone. */
const SHORE_REACH = 1.12;
const RING_REACH = 1.24;
/** Plots that get trees which can be seen from far away. In a city with more, some lawns stay empty. */
const FAR_TREES = 40_000;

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
  ) {}

  /** Writes `count` instances, each with the matrix that `write` gives. */
  show(count: number, write: (matrix: THREE.Matrix4, i: number) => void): void {
    if (this.mesh === null || count > this.mesh.instanceMatrix.count) {
      if (this.mesh !== null) {
        this.group.remove(this.mesh);
        this.mesh.dispose();
      }
      const capacity = Math.ceil(count * 1.25);
      this.mesh = new THREE.InstancedMesh(this.shape, this.material, capacity);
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

/** All kinds of plots with trees. */
const TREES: readonly Trees[] = [
  ...Array.from({ length: TREE_GROUPS }, (_, group) => ({ isAvenue: false, group })),
  ...Array.from({ length: AVENUES }, (_, group) => ({ isAvenue: true, group })),
];

/**
 * What stands on the free ground of all folders and along the streets: ponds, and trees from far away. Models draws the
 * trees nearby.
 *
 * shortcut: every change of the ground writes everything here again, a slice with every picture. If a tree ever stands
 * in a new house for too long, give each piece of the path its own places in the buffers.
 */
export class Parks {
  readonly group = new THREE.Group();
  /** From the outside in: the path around the pond, its shore, the water. */
  private readonly rings: readonly (readonly [Layer, reach: number, height: number])[];
  private readonly trees: readonly Layer[];
  /** Up to which distance Models shows trees: per unit of their height, and at all. */
  private readonly near = { value: new THREE.Vector2() };

  constructor() {
    const { group } = this;
    const flat = (color: string, order: number): THREE.MeshLambertMaterial =>
      new THREE.MeshLambertMaterial({ color, ...pulled(order) });
    const pond = pondShape();
    const water = new THREE.MeshStandardMaterial({
      color: '#2d4b57',
      roughness: 0.4,
      ...pulled(3),
    });
    this.rings = [
      [new Layer(group, pond, flat('#b3a283', 1)), RING_REACH, LAYERS.path],
      [new Layer(group, pond, flat('#5d7638', 2)), SHORE_REACH, LAYERS.shore],
      [new Layer(group, pond, water), 1, LAYERS.water],
    ];
    const far = farMaterial(this.near);
    this.trees = TREES.map((trees) => new Layer(group, farTrees(trees), far));
  }

  /** Writes everything again. Until the end, what was there before may still be shown. */
  *draw(layout: CityLayout): Work<void> {
    const pace = new Pace();
    const ponds: number[] = [];
    /** For each kind the corners of its plots, x and z. */
    const spots = TREES.map((): number[] => []);
    let free = 0;
    for (const { use, used } of [layout.north, layout.south]) {
      for (let step = 0; step < used; step++) {
        if (pace.isDue()) yield;
        free += (use[step] ?? 0) > 1 ? 1 : 0;
      }
    }
    const share = Math.min(1, FAR_TREES / Math.max(1, free));
    let left = 0;
    for (const half of [layout.north, layout.south]) {
      const { path, use, used } = half;
      for (const step of pondsOn(half)) {
        ponds.push(
          half.xOf(path.columnOf(step)) + CELL / 2,
          half.zOf(path.lineOf(step)) + CELL / 2,
        );
      }
      yield;
      for (let step = 0; step < used; step++) {
        if (pace.isDue()) yield;
        if ((use[step] ?? 0) <= 1) {
          continue;
        }
        left += share;
        if (left < 1) {
          continue;
        }
        left -= 1;
        const trees = treesOn(half, step);
        if (trees !== null) {
          const kind = trees.group + (trees.isAvenue ? TREE_GROUPS : 0);
          spots[kind]?.push(half.xOf(path.columnOf(step)), half.zOf(path.lineOf(step)));
        }
      }
    }
    for (const [layer, reach, height] of this.rings) {
      layer.show(ponds.length / 2, (matrix, i) => {
        matrix
          .makeScale(POND * reach, 1, POND * reach)
          .setPosition(ponds[2 * i] ?? 0, FLOOR + height, ponds[2 * i + 1] ?? 0);
      });
    }
    for (const [kind, layer] of this.trees.entries()) {
      yield;
      const all = spots[kind] ?? [];
      layer.show(all.length / 2, (matrix, i) => {
        matrix
          .makeScale(CELL, CELL * PARK_HEIGHT, CELL)
          .setPosition(all[2 * i] ?? 0, FLOOR, all[2 * i + 1] ?? 0);
      });
    }
  }

  /** Tells how far Models got: trees taller than so many units per unit of distance are its own, up to `reach`. */
  leave(perHeight: number, reach: number): void {
    this.near.value.set(perHeight, reach);
  }
}

/** What lies flat on something else: the higher the order, the more it wins where depths are about equal. */
export const pulled = (order: number): THREE.MaterialParameters => ({
  polygonOffset: true,
  polygonOffsetFactor: -order,
  polygonOffsetUnits: -4 * order,
});
