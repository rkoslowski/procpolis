import * as THREE from 'three';

import type { Box } from '../layout/treemap';
import { DAY } from './kit/material';
import { BAND, bandGeometry, pixelOf, riseOver } from './roads';

/** How long a light flies, in seconds. */
export const CALL_SECONDS = 0.9;
/** A build starts hundreds of programs per second. With more lights, nobody would see the city any more. */
export const MOST_CALLS = 24;
/** In pixels. */
const WIDTH = 4;

/** Which lights fly at the moment, by the row of the program they fly to. */
export class Calls {
  private readonly until: number[] = Array<number>(MOST_CALLS).fill(-Infinity);
  private readonly rows: number[] = Array<number>(MOST_CALLS).fill(-1);

  /**
   * A place for another light, or null: then there are enough, or one is on its way to that program already. `now` is in
   * seconds.
   */
  add(row: number, now: number): number | null {
    if (this.rows.some((other, i) => other === row && (this.until[i] ?? 0) > now)) {
      return null;
    }
    const free = this.until.findIndex((end) => end <= now);
    if (free < 0) {
      return null;
    }
    this.until[free] = now + CALL_SECONDS;
    this.rows[free] = row;
    return free;
  }

  isBusy(now: number): boolean {
    return this.until.some((end) => end > now);
  }

  clear(): void {
    this.until.fill(-Infinity);
  }
}

const VERTEX = /* glsl */ `
${BAND}
uniform float now;
attribute float began;
varying float vBehind;
varying float vSide;
void main() {
  float age = (now - began) / ${CALL_SECONDS.toFixed(2)};
  // The light has a tail, which has arrived a little after it.
  vBehind = (age * 1.35 - along) / 0.35;
  vSide = side;
  gl_Position = age < 0.0 || age > 1.0 ? vec4(2.0, 2.0, 2.0, 1.0) : band(${WIDTH.toFixed(1)});
}
`;

const FRAGMENT = /* glsl */ `
uniform float day;
varying float vBehind;
varying float vSide;
void main() {
  if (vBehind < 0.0 || vBehind > 1.0) discard;
  float tail = 1.0 - vBehind;
  // The blue of a program that starts, nearly white at its tip.
  vec3 color = mix(vec3(0.03, 0.32, 1.0), vec3(0.8, 0.92, 1.0), smoothstep(0.8, 1.0, tail));
  float edge = 1.0 - smoothstep(0.5, 1.0, abs(vSide));
  gl_FragColor = vec4(color, tail * edge * mix(0.85, 1.0, day));
  #include <colorspace_fragment>
}
`;

/**
 * Lights that fly from the kernel to the programs it starts. Every program begins as a system call, execve(2), so they come
 * out of the Reichstag. One instanced mesh; the shader moves them, so only a new one has to be written.
 */
export class Launches {
  readonly group = new THREE.Group();
  private readonly calls = new Calls();
  private readonly start = new THREE.Vector3();
  private readonly pixel = { value: 0.001 };
  private readonly time = { value: 0 };
  private readonly geometry = bandGeometry();
  private readonly goal = new THREE.InstancedBufferAttribute(new Float32Array(MOST_CALLS * 4), 4);
  private readonly began = new THREE.InstancedBufferAttribute(
    new Float32Array(MOST_CALLS).fill(-10),
    1,
  );
  private readonly mesh: THREE.Mesh;

  constructor() {
    this.geometry.setAttribute('goal', this.goal);
    this.geometry.setAttribute('began', this.began);
    this.geometry.instanceCount = MOST_CALLS;
    this.mesh = new THREE.Mesh(
      this.geometry,
      new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: { start: { value: this.start }, pixel: this.pixel, now: this.time, day: DAY },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.group.add(this.mesh);
  }

  /** Sends a light from `from` to the roof of a program. Returns whether there is one. `now` is in seconds. */
  send(row: number, from: THREE.Vector3, box: Box, now: number): boolean {
    const slot = this.calls.add(row, now);
    if (slot === null) {
      return false;
    }
    this.start.copy(from);
    const x = box.x + box.width / 2;
    const z = box.z + box.depth / 2;
    const top = box.base + box.height;
    this.goal.setXYZW(slot, x, top, z, riseOver(Math.hypot(x - from.x, z - from.z)));
    this.began.setX(slot, now);
    this.goal.needsUpdate = true;
    this.began.needsUpdate = true;
    return true;
  }

  clear(): void {
    this.calls.clear();
  }

  /** `now` is in milliseconds. */
  animate(now: number, camera: THREE.PerspectiveCamera, height: number): void {
    this.time.value = now / 1000;
    this.pixel.value = pixelOf(camera, height);
    this.mesh.visible = this.calls.isBusy(now / 1000);
  }
}
