import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { PERSON_WIDTH, type Person } from '../layout/people';
import { hitBox, type Box, type Ray } from '../layout/treemap';
import type { PeopleView } from '../store/people-lens';
import type { ProcessStore } from '../store/processes';
import { heat, LENS_COLORS } from './heat';

/** A figure with a head, in a unit cube with its corner at the origin like all other boxes. */
function figure(): THREE.BufferGeometry {
  const head = 0.15; // radius, compared with the height
  const body = 1 - 2 * head + 0.04;
  return mergeGeometries([
    new THREE.CylinderGeometry(0.25, 0.5, body, 10).translate(0, body / 2, 0),
    // Wider than high, because the box it is drawn into is narrower than high.
    new THREE.SphereGeometry(head, 10, 8)
      .scale(1 / PERSON_WIDTH, 1, 1 / PERSON_WIDTH)
      .translate(0, 1 - head, 0),
  ]).translate(0.5, 0, 0.5);
}

/**
 * Draws the inhabitants (ADR 0017): again one shape drawn many times. There are some hundreds of
 * them, so all are written anew whenever something is different.
 */
export class People {
  readonly group = new THREE.Group();
  private readonly geometry = figure();
  private readonly material = new THREE.MeshStandardMaterial({ roughness: 0.7 });
  private mesh: THREE.InstancedMesh | null = null;
  private people: readonly Person[] = [];

  get all(): readonly Person[] {
    return this.people;
  }

  find(id: number): Box | null {
    return this.people.find((person) => person.id === id)?.box ?? null;
  }

  pick(ray: Ray): { id: number; distance: number } | null {
    let best = Infinity;
    let found: number | null = null;
    for (const { id, box } of this.people) {
      const distance = hitBox(box, ray);
      if (distance < best) {
        best = distance;
        found = id;
      }
    }
    return found === null ? null : { id: found, distance: best };
  }

  /** Colors them by what the lens says about them, or else by their load. */
  show(people: readonly Person[], processes: ProcessStore, view: PeopleView | null): void {
    this.people = people;
    if (this.mesh === null || this.mesh.instanceMatrix.count < people.length) {
      if (this.mesh !== null) {
        this.group.remove(this.mesh);
        this.mesh.dispose();
      }
      const room = Math.ceil(people.length * 1.25);
      this.mesh = new THREE.InstancedMesh(this.geometry, this.material, room);
      this.mesh.frustumCulled = false; // its bounds would have to follow every change
      this.group.add(this.mesh);
    }
    const { mesh } = this;
    mesh.count = people.length;
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    people.forEach(({ id, box: { x, z, width, depth, base, height } }, i) => {
      mesh.setMatrixAt(i, matrix.makeScale(width, height, depth).setPosition(x, base, z));
      const category = view?.category(id) ?? null;
      if (category === null) {
        // The root makes small loads visible: a tenth of a processor is a third of the way to red.
        const share = Math.sqrt(Math.min(1, processes.load(id) ?? 0));
        heat(color, share, 0.82 - 0.27 * share); // who rests is pale
      } else {
        color.setHex(LENS_COLORS[category % LENS_COLORS.length] ?? 0);
      }
      mesh.setColorAt(i, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor !== null) {
      mesh.instanceColor.needsUpdate = true;
    }
  }
}
