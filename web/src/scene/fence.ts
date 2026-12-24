import * as THREE from 'three';

/** How high it is, compared with its distance: about as many pixels everywhere. */
const HEIGHT = 0.02;
const LEAST = 1.5;

/** A curtain of light along the edge of the folder that is selected. Its outline isn't a rectangle. */
export class Fence {
  readonly mesh: THREE.Mesh;

  constructor() {
    this.mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        depthWrite: false,
        side: THREE.DoubleSide,
        transparent: true,
        vertexShader: /* glsl */ `
varying float vUp;
void main() {
  vUp = position.y;
  vec3 at = (modelMatrix * vec4(position, 1.0)).xyz;
  at.y += position.y * max(${LEAST.toFixed(1)}, distance(cameraPosition, at) * ${HEIGHT.toFixed(3)});
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
}`,
        fragmentShader: /* glsl */ `
varying float vUp;
void main() {
  gl_FragColor = vec4(1.0, 1.0, 1.0, mix(0.95, 0.12, smoothstep(0.0, 0.9, vUp)));
}`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** `lines` has x and z of both ends of each piece. None take it away. */
  show(lines: readonly number[], floor: number): void {
    this.mesh.visible = lines.length > 0;
    const count = lines.length / 4;
    const at = new Float32Array(count * 12);
    const index = new Uint32Array(count * 6);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 4; k++) {
        const end = k % 2;
        at[12 * i + 3 * k] = lines[4 * i + 2 * end] ?? 0;
        at[12 * i + 3 * k + 1] = k < 2 ? 0 : 1;
        at[12 * i + 3 * k + 2] = lines[4 * i + 2 * end + 1] ?? 0;
      }
      index.set(
        [0, 1, 2, 2, 1, 3].map((corner) => 4 * i + corner),
        6 * i,
      );
    }
    const { geometry } = this.mesh;
    geometry.dispose();
    geometry.setAttribute('position', new THREE.BufferAttribute(at, 3));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    this.mesh.position.y = floor + 0.05;
  }
}
