import * as THREE from 'three';

import type { Box } from '../layout/treemap';

/** What lights up a building for a moment, and for how long. */
export const GLOWS = {
  /** The file was changed or written to. */
  changed: { color: new THREE.Color(1, 1, 1), seconds: 2.2 },
  /** The program started. */
  started: { color: new THREE.Color(0.03, 0.32, 1), seconds: 2.2 },
  /** Something went wrong. It stays until somebody has seen it. */
  failed: { color: new THREE.Color(1, 0.015, 0.01), seconds: 10 },
} as const;
export type Glow = keyof typeof GLOWS;

/** What shines behind the windows of a building. */
export interface Light {
  /** How many windows, from 1 to LIT_LEVELS - 1. */
  readonly level: number;
  /** How hard those inside work, from 0 to WARMTHS - 1. */
  readonly warmth: number;
}

/** With more at the same time, the oldest make room. */
const CAPACITY = 2048;

const VERTEX = /* glsl */ `
uniform float now;
attribute float street;
attribute vec3 corner;
attribute vec3 size;
attribute vec3 tint;
attribute vec2 times;
varying vec3 vAt;
varying vec3 vSide;
varying float vBand;
varying float vReach;
flat varying vec3 vSize;
flat varying vec3 vTint;
flat varying float vStreet;
varying float vShare;
void main() {
  float age = now - times.x;
  // It appears quickly, stays for most of its time if that is long, and fades out softly.
  float fade = 1.0 - smoothstep(times.y > 5.0 ? 0.75 : 0.15, 1.0, age / max(times.y, 0.01));
  vShare = smoothstep(0.0, 0.08, age) * fade;
  float away = distance(cameraPosition, corner + size * 0.5);
  // Never thinner than a few pixels, or a large city would hide it.
  vBand = max(0.3, away * 0.0035);
  vReach = max(1.2 + 0.3 * min(size.x, size.z), away * 0.008);
  vec3 out3 = position * 2.0 - 1.0;
  float margin = street > 0.5 ? vReach : max(0.05, away * 0.0006);
  vec3 p = position * size + vec3(out3.x, street > 0.5 ? 0.0 : max(out3.y, 0.0), out3.z) * margin;
  vAt = p;
  vSize = size;
  vTint = tint;
  vStreet = street;
  vSide = normal;
  gl_Position = vShare <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(corner + p + vec3(0.0, street * 0.1, 0.0), 1.0);
}
`;

const FRAGMENT = /* glsl */ `
varying vec3 vAt;
varying vec3 vSide;
varying float vBand;
varying float vReach;
flat varying vec3 vSize;
flat varying vec3 vTint;
flat varying float vStreet;
varying float vShare;
void main() {
  float light;
  if (vStreet > 0.5) {
    vec2 q = max(max(-vAt.xz, vAt.xz - vSize.xz), 0.0);
    light = max(0.0, 1.0 - length(q) / vReach);
    light = 0.85 * light * light;
  } else if (vSide.y > 0.5) {
    vec2 edge = min(vAt.xz, vSize.xz - vAt.xz);
    light = 1.0 - smoothstep(vBand * 0.4, vBand * 1.6, min(edge.x, edge.y));
  } else {
    light = 1.0 - smoothstep(vBand * 0.6, vBand * 1.6, vSize.y - vAt.y);
  }
  gl_FragColor = vec4(vTint, light * vShare);
  if (gl_FragColor.a < 0.004) discard;
  #include <colorspace_fragment>
}
`;

/**
 * Light on the edges of a roof and on the street around a building to which something just happened. The building itself
 * stays visible. One instanced mesh; the shader fades each light by its age, so nothing has to be written while it does.
 */
export class Glows {
  readonly group = new THREE.Group();
  private readonly time = { value: 0 };
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly corner = instanced(3);
  private readonly size = instanced(3);
  private readonly tint = instanced(3);
  private readonly times = instanced(2);
  /** Which place in the buffers each building has, and what it shows until when. */
  private readonly slots = new Map<string, { slot: number; glow: Glow; until: number }>();
  private readonly owners: (string | undefined)[] = [];
  private next = 0;

  /** `box` is a unit cube with its corner at the origin. */
  constructor(box: THREE.BufferGeometry) {
    const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0.5);
    const parts = [box, plane] as const;
    const join = (name: string): THREE.Float32BufferAttribute =>
      new THREE.Float32BufferAttribute(
        parts.flatMap((part) => Array.from(part.getAttribute(name).array)),
        3,
      );
    const corners = box.getAttribute('position').count;
    this.geometry.setAttribute('position', join('position'));
    this.geometry.setAttribute('normal', join('normal'));
    this.geometry.setAttribute(
      'street',
      new THREE.Float32BufferAttribute(
        parts.flatMap((part, i) => Array<number>(part.getAttribute('position').count).fill(i)),
        1,
      ),
    );
    this.geometry.setIndex([
      ...Array.from(box.index?.array ?? []),
      ...Array.from(plane.index?.array ?? [], (i) => i + corners),
    ]);
    this.geometry.setAttribute('corner', this.corner);
    this.geometry.setAttribute('size', this.size);
    this.geometry.setAttribute('tint', this.tint);
    this.geometry.setAttribute('times', this.times);
    this.geometry.instanceCount = 0;
    const mesh = new THREE.Mesh(
      this.geometry,
      new THREE.ShaderMaterial({
        depthWrite: false,
        fragmentShader: FRAGMENT,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -8,
        transparent: true,
        uniforms: { now: this.time },
        vertexShader: VERTEX,
      }),
    );
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }

  /**
   * Lights up what stands in `box`, whose roof is its lid. `id` names it, so that it never has two lights. Red isn't replaced
   * by others. It waits for `delay` seconds, for example until a new house stands.
   */
  light(id: string, { x, z, width, depth, base, height }: Box, glow: Glow, delay = 0): void {
    const now = this.time.value + delay;
    const old = this.slots.get(id);
    if (old?.glow === 'failed' && glow !== 'failed' && old.until > now) {
      return;
    }
    const slot = old?.slot ?? this.next;
    if (old === undefined) {
      this.next = (this.next + 1) % CAPACITY;
      const owner = this.owners[slot];
      if (owner !== undefined) {
        this.slots.delete(owner);
      }
      this.owners[slot] = id;
    }
    const { color, seconds } = GLOWS[glow];
    this.slots.set(id, { slot, glow, until: now + seconds });
    this.corner.setXYZ(slot, x, base, z);
    this.size.setXYZ(slot, width, height, depth);
    this.tint.setXYZ(slot, color.r, color.g, color.b);
    this.times.setXY(slot, now, seconds);
    this.geometry.instanceCount = Math.max(this.geometry.instanceCount, slot + 1);
    for (const attribute of [this.corner, this.size, this.tint, this.times]) {
      attribute.addUpdateRange(slot * attribute.itemSize, attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }

  /** Takes all lights away: the city is another one now. */
  clear(): void {
    this.slots.clear();
    this.owners.length = 0;
    this.next = 0;
    this.geometry.instanceCount = 0;
  }

  /** `now` is in milliseconds. */
  animate(now: number): void {
    this.time.value = now / 1000;
  }
}

const instanced = (size: number): THREE.InstancedBufferAttribute =>
  new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * size), size);
