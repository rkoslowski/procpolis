import * as THREE from 'three';

import type { CityLayout } from '../layout/districts';
import type { Light } from './glows';
import { DAY, lamplight, litShare } from './kit/material';

/** Above the slab of the folder with its lawns and streets, or they would flicker. */
const RAISED = 0.17;
/** How far the light reaches beyond the walls, in sides of the building. */
const REACH = 0.9;
/** At least this far on screen, compared with the distance: a few pixels. Or a large city would look asleep. */
const LEAST = 0.006;

/**
 * The light that falls from lit windows onto the ground at night. From above one sees roofs, not windows, so this
 * shows from far away where somebody is.
 *
 * shortcut: these are flat patches, no lights, so they don't brighten the walls next door. Real lights cost every
 * pixel something; think of them only for the few buildings next to the camera.
 */
export class Shine {
  readonly group = new THREE.Group();
  private mesh: THREE.InstancedMesh | null = null;
  private readonly plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private readonly material = new THREE.MeshBasicMaterial({
    // Not additive: where many overlap, that would turn white.
    depthWrite: false,
    fog: false, // or the light of a large city would drown in the haze
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
    transparent: true,
  });

  constructor() {
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.day = DAY;
      shader.vertexShader = `varying vec2 vPatch;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vPatch = position.xz * 2.0;
vec2 halfSize = 0.5 * vec2(instanceMatrix[0][0], instanceMatrix[2][2]);
float away = distance(cameraPosition, instanceMatrix[3].xyz);
transformed.xz *= max(vec2(1.0), away * ${LEAST.toFixed(4)} / halfSize);`,
      );
      shader.fragmentShader =
        `uniform float day;\nvarying vec2 vPatch;\n${shader.fragmentShader}`.replace(
          '#include <opaque_fragment>',
          `float fade = max(0.0, 1.0 - length(vPatch));
diffuseColor.a *= fade * fade * (1.0 - day);
#include <opaque_fragment>`,
        );
    };
  }

  /** `lights` has each row that has any. */
  show(layout: CityLayout, lights: ReadonlyMap<number, Light>): void {
    const rows = [...lights].filter(([row]) => (layout.width[row] ?? 0) > 0);
    if (this.mesh === null || rows.length > this.mesh.instanceMatrix.count) {
      if (this.mesh !== null) {
        this.group.remove(this.mesh);
        this.mesh.dispose();
      }
      this.mesh = new THREE.InstancedMesh(
        this.plane,
        this.material,
        Math.ceil(rows.length * 1.5) + 16,
      );
      this.mesh.frustumCulled = false;
      this.group.add(this.mesh);
    }
    const { mesh } = this;
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    rows.forEach(([row, { level, warmth }], i) => {
      const width = layout.width[row] ?? 0;
      const depth = layout.depth[row] ?? 0;
      const more = 2 * REACH * Math.max(width, depth);
      matrix.makeScale(width + more, 1, depth + more);
      matrix.setPosition(
        (layout.x[row] ?? 0) + width / 2,
        (layout.base[row] ?? 0) + RAISED,
        (layout.z[row] ?? 0) + depth / 2,
      );
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, color.setRGB(...lamplight(warmth)).multiplyScalar(0.5 + litShare(level)));
    });
    mesh.count = rows.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor !== null) {
      mesh.instanceColor.needsUpdate = true;
    }
  }
}
