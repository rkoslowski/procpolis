import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { CityLayout } from '../layout/districts';
import { CELL, FLOOR } from '../layout/plots';
import { hasLamp, plotsAround } from '../layout/ground';
import { LAMP_AT } from './ground';
import { DAY } from './kit/material';

/** Lamps are drawn up to this distance, and never more than so many. */
const LAMP_REACH = 300;
const LAMPS = 1500;
const LAMP_HEIGHT = 3.4;

/** A pole with a lantern, one unit high. */
function lampModel(): THREE.BufferGeometry {
  const part = (geometry: THREE.BufferGeometry, color: string, shines: number) => {
    const count = geometry.getAttribute('position').count;
    const paint = new THREE.Color(color);
    const colors = Array.from({ length: count }, () => [paint.r, paint.g, paint.b]).flat();
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const shine = new Array<number>(count).fill(shines);
    geometry.setAttribute('shine', new THREE.Float32BufferAttribute(shine, 1));
    return geometry;
  };
  return mergeGeometries([
    part(
      new THREE.CylinderGeometry(0.014, 0.026, 0.86, 5, 1, true).translate(0, 0.43, 0),
      '#2f3a36',
      0,
    ),
    part(new THREE.CylinderGeometry(0.07, 0.045, 0.1, 6, 1).translate(0, 0.9, 0), '#f1ead8', 1),
    part(new THREE.ConeGeometry(0.085, 0.05, 6).translate(0, 0.975, 0), '#2f3a36', 0),
  ]);
}

/** The lamps along the streets nearby. Their light is painted on the ground. */
export class Lamps {
  readonly mesh: THREE.InstancedMesh;

  constructor() {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.day = DAY;
      shader.vertexShader =
        `attribute float shine;\nvarying float vShine;\n${shader.vertexShader}`.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvShine = shine;',
        );
      shader.fragmentShader =
        `uniform float day;\nvarying float vShine;\n${shader.fragmentShader}`.replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.8, 0.52) * vShine * (1.0 - day);',
        );
    };
    this.mesh = new THREE.InstancedMesh(lampModel(), material, LAMPS);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }

  /** Puts lamps along the streets around the camera. */
  show(layout: CityLayout, { x, y, z }: THREE.Vector3): void {
    const { mesh } = this;
    const matrix = new THREE.Matrix4().makeScale(LAMP_HEIGHT, LAMP_HEIGHT, LAMP_HEIGHT);
    // What the height of the camera leaves of the distance.
    const reach = Math.sqrt(Math.max(0, LAMP_REACH ** 2 - y ** 2));
    let count = 0;
    for (const half of reach === 0 ? [] : [layout.north, layout.south]) {
      const at = CELL / 2 + LAMP_AT;
      plotsAround(half, x, z, reach, (step, left, back) => {
        if (count < LAMPS && hasLamp(half, step)) {
          // The map runs away from the center, so in the north its front is at the back.
          matrix.setPosition(left + at, FLOOR, half.isNorth ? back + CELL - at : back + at);
          mesh.setMatrixAt(count++, matrix);
        }
      });
    }
    mesh.count = count;
    mesh.visible = count > 0;
    mesh.instanceMatrix.needsUpdate = true;
  }
}
