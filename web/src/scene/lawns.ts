import * as THREE from 'three';

import { Building } from '../layout/buildings';
import type { CityLayout, Rect } from '../layout/treemap';
import { FAR_WALLS } from './kit/material';

/** How high a lawn lies above the slab of its folder, or both would flicker. */
const RAISED = 0.06;

/**
 * Free ground as lawns: the green of the city from far away. Models puts the trees on those nearby.
 *
 * shortcut: every change of free ground writes all lawns again. If that ever shows in a large city, give each
 * folder its own places in the buffer.
 */
export class Lawns {
  readonly group = new THREE.Group();
  private mesh: THREE.InstancedMesh | null = null;

  /** `box` is the unit cube of City, `material` its material. */
  constructor(
    private readonly box: THREE.BufferGeometry,
    private readonly material: THREE.Material,
  ) {}

  show(layout: CityLayout): void {
    const lawns: (Rect & { readonly base: number })[] = [];
    for (const { x, z, base, cellWidth, cellDepth, columns, from, to } of layout.vacant.values()) {
      const add = (column: number, row: number, wide: number, deep: number): void => {
        if (wide > 0 && deep > 0) {
          lawns.push({
            x: x + (column + 0.05) * cellWidth,
            z: z + (row + 0.05) * cellDepth,
            width: (wide - 0.1) * cellWidth,
            depth: (deep - 0.1) * cellDepth,
            base,
          });
        }
      };
      // What is left of the row with the last file, then the empty rows in front of it.
      const used = from % columns;
      const next = Math.ceil(from / columns);
      if (used > 0) {
        add(used, next - 1, columns - used, 1);
      }
      add(0, next, columns, to / columns - next);
    }

    if (this.mesh === null || lawns.length > this.mesh.instanceMatrix.count) {
      this.mesh = this.replace(Math.ceil(lawns.length * 1.25));
    }
    const { mesh } = this;
    const matrix = new THREE.Matrix4();
    lawns.forEach(({ x, z, width, depth, base }, i) => {
      mesh.setMatrixAt(i, matrix.makeScale(width, RAISED, depth).setPosition(x, base, z));
    });
    mesh.count = lawns.length;
    mesh.instanceMatrix.needsUpdate = true;
  }

  private replace(capacity: number): THREE.InstancedMesh {
    if (this.mesh !== null) {
      this.group.remove(this.mesh);
      this.mesh.dispose();
      this.mesh.geometry.dispose();
    }
    const geometry = this.box.clone();
    const looks = new Uint8Array(capacity).fill(Building.Park);
    geometry.setAttribute('look', new THREE.InstancedBufferAttribute(looks, 1));
    const mesh = new THREE.InstancedMesh(geometry, this.material, capacity);
    const green = new THREE.Color(FAR_WALLS[Building.Park]);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    for (let i = 0; i < capacity; i++) {
      green.toArray(mesh.instanceColor.array, i * 3);
    }
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }
}
