import * as THREE from 'three';

import type { Box } from '../layout/treemap';

/** How far the ring is away from the walls, and how wide it is, compared with the building. */
const GAP = 0.1;
const WIDTH = 0.09;

/** A white ring on the street around the building in which the selected process lives. */
export class Ring {
  readonly mesh: THREE.Mesh;
  private readonly size = { value: new THREE.Vector3() };

  constructor() {
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -12,
        transparent: true,
        uniforms: { size: this.size },
        vertexShader: /* glsl */ `
varying vec2 vAt;
varying float vWide;
uniform vec3 size;
void main() {
  // At least two pixels wide, from however far away.
  vec3 middle = modelMatrix[3].xyz;
  vWide = max(size.z, distance(cameraPosition, middle) * 0.003);
  vec2 all = size.xy + 4.0 * vWide;
  vAt = position.xz * all;
  gl_Position = projectionMatrix * viewMatrix * vec4(middle + vec3(vAt.x, 0.0, vAt.y), 1.0);
}`,
        fragmentShader: /* glsl */ `
varying vec2 vAt;
varying float vWide;
uniform vec3 size;
void main() {
  // The distance to a rectangle with round corners.
  float corner = 0.3 * min(size.x, size.y);
  vec2 q = abs(vAt) - size.xy * 0.5 + corner;
  float away = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
  float soft = fwidth(away);
  float line = smoothstep(-soft, soft, away) * (1.0 - smoothstep(vWide - soft, vWide + soft, away));
  if (line < 0.01) discard;
  gl_FragColor = vec4(vec3(1.0), line);
}`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** Lays it around a box, or takes it away. */
  show(box: Box | null): void {
    this.mesh.visible = box !== null;
    if (box !== null) {
      const { x, z, width, depth, base } = box;
      const least = Math.min(width, depth);
      this.mesh.position.set(x + width / 2, base + 0.12, z + depth / 2);
      this.size.value.set(width + 2 * GAP * least, depth + 2 * GAP * least, WIDTH * least);
    }
  }
}
