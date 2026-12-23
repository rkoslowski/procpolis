import * as THREE from 'three';

import { ROAD_KINDS, type Road, type RoadKind } from '../layout/roads';
import type { Box } from '../layout/treemap';
import { DAY } from './kit/material';

/** Colors that no glow uses. */
export const ROAD_COLORS: Readonly<Record<RoadKind, number>> = {
  network: 0xff9a1f,
  pipe: 0xffe04a,
  socket: 0x1fd6c4,
  library: 0xff7ab8,
};
/** Of each kind, those with the most connections. A desktop loads hundreds of libraries. */
export const MAX_ROADS = 80;
const CAPACITY = MAX_ROADS * ROAD_KINDS.length;
const SEGMENTS = 48;
/** In pixels. The network has two lanes, one for each direction. There are always many libraries. */
const WIDTHS: Readonly<Record<RoadKind, number>> = { network: 7, pipe: 3, socket: 3, library: 1.6 };
/** How high a road rises: over the houses next to it, and more if it goes far. */
const LEAST_RISE = 12;
const RISE = 0.12;

/** Instead of how far the lights have come. */
const SILENT = -1;

/** How many lights a second set off with this many bytes: a thousandfold is about three times as many. */
export const lightsPerSecond = (bytes: number): number =>
  bytes <= 0 ? 0 : 0.25 + 0.35 * Math.log10(1 + bytes / 100);

const VERTEX = /* glsl */ `
uniform vec3 start;
uniform float pixel;
attribute float along;
attribute float side;
attribute vec4 goal;
attribute vec3 tint;
attribute vec2 lights;
attribute float wide;
varying float vAlong;
varying float vSide;
varying vec3 vTint;
varying vec2 vLights;
flat varying float vWide;
// Up from the start, across, and down: nothing on the way is as high.
vec3 at(float t) {
  float q = 2.0 * t - 1.0;
  vec3 p = mix(start, goal.xyz, t * t * (3.0 - 2.0 * t));
  p.y += goal.w * (1.0 - q * q * q * q);
  return p;
}
void main() {
  vAlong = along;
  vSide = side;
  vTint = tint;
  vLights = lights;
  vWide = wide;
  vec3 here = at(along);
  vec3 ahead = at(min(1.0, along + 0.01)) - at(max(0.0, along - 0.01));
  vec3 toEye = cameraPosition - here;
  // A flat band that always faces the camera, with the same width on screen from everywhere.
  vec3 across = cross(ahead, toEye);
  here += normalize(across + vec3(1e-6)) * side * wide * 0.5 * pixel * length(toEye);
  gl_Position = projectionMatrix * viewMatrix * vec4(here, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform float day;
varying float vAlong;
varying float vSide;
varying vec3 vTint;
varying vec2 vLights;
flat varying float vWide;
void main() {
  // Dark edges, or it couldn't be seen in front of a bright house.
  float edge = smoothstep(0.55, 0.9, abs(vSide));
  vec3 color = vTint * mix(0.75, 0.9, day);
  if (vWide > ${WIDTHS.network.toFixed(1)} - 0.5) {
    // Traffic keeps to the right: away on one side, back on the other.
    float lane = vSide > 0.0 ? vLights.x : vLights.y;
    float phase = vSide > 0.0 ? vAlong * 14.0 - lane : vAlong * 14.0 + lane;
    float light = smoothstep(0.62, 0.72, fract(phase)) * smoothstep(1.0, 0.92, fract(phase));
    light *= step(0.0, lane); // a silent lane has none
    color = mix(vTint * 0.45, vec3(1.6, 1.4, 1.0), light);
  }
  gl_FragColor = vec4(mix(color, vec3(0.02), edge * 0.8), 0.92);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

interface Drawn {
  readonly key: string;
  readonly out: number;
  readonly back: number;
}

/** Roads from one point to many, as bands in the air. One instanced mesh; the shader bends it into each road. */
export class Roads {
  readonly group = new THREE.Group();
  private readonly start = new THREE.Vector3();
  private readonly pixel = { value: 0.001 };
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly goal = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4);
  private readonly tint = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3);
  private readonly lights = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 2), 2);
  private readonly wide = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY), 1);
  private readonly mesh: THREE.Mesh;
  private drawn: readonly Drawn[] = [];
  /** How far the lights of each road have come, so that they don't jump when something else changes. */
  private phases = new Map<string, { out: number; back: number }>();
  private before = 0;

  constructor() {
    const along: number[] = [];
    const side: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= SEGMENTS; i++) {
      along.push(i / SEGMENTS, i / SEGMENTS);
      side.push(-1, 1);
      if (i > 0) {
        const k = 2 * i;
        index.push(k - 2, k - 1, k, k, k - 1, k + 1);
      }
    }
    this.geometry.setIndex(index);
    // Three.js wants positions, though the shader makes its own.
    this.geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(along.length * 3), 3),
    );
    this.geometry.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
    this.geometry.setAttribute('side', new THREE.Float32BufferAttribute(side, 1));
    this.geometry.setAttribute('goal', this.goal);
    this.geometry.setAttribute('tint', this.tint);
    this.geometry.setAttribute('lights', this.lights);
    this.geometry.setAttribute('wide', this.wide);
    this.geometry.instanceCount = 0;
    this.mesh = new THREE.Mesh(
      this.geometry,
      new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: { start: { value: this.start }, pixel: this.pixel, day: DAY },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.group.add(this.mesh);
  }

  /** `boxOf` finds where a road ends; one that leads nowhere is left out. `from` is the home of the selection. */
  show(roads: readonly Road[], from: Box | null, boxOf: (to: Road['to']) => Box | null): void {
    const drawn: Drawn[] = [];
    const color = new THREE.Color();
    for (const { kind, to, sent, received } of from === null ? [] : shownRoads(roads)) {
      const box = boxOf(to);
      if (box === null || from === null) {
        continue;
      }
      const i = drawn.length;
      const x = box.x + box.width / 2;
      const z = box.z + box.depth / 2;
      const far = Math.hypot(x - from.x - from.width / 2, z - from.z - from.depth / 2);
      this.goal.setXYZW(i, x, box.base + box.height, z, LEAST_RISE + RISE * far + from.height);
      color.setHex(ROAD_COLORS[kind]).toArray(this.tint.array, i * 3);
      this.wide.setX(i, WIDTHS[kind]);
      drawn.push({
        key: `${kind} ${String(to)}`,
        out: lightsPerSecond(sent),
        back: lightsPerSecond(received),
      });
    }
    this.drawn = drawn;
    this.phases = new Map(
      drawn.map(({ key }) => [key, this.phases.get(key) ?? { out: 0, back: 0 }]),
    );
    this.geometry.instanceCount = drawn.length;
    this.mesh.visible = drawn.length > 0;
    for (const attribute of [this.goal, this.tint, this.wide]) {
      attribute.needsUpdate = true;
    }
  }

  /** Moves the lights, and the start if that walks around. */
  animate(
    now: number,
    start: THREE.Vector3 | null,
    camera: THREE.PerspectiveCamera,
    height: number,
  ): void {
    const seconds = Math.min(0.1, (now - this.before) / 1000);
    this.before = now;
    if (!this.mesh.visible) {
      return;
    }
    if (start !== null) {
      this.start.copy(start);
    }
    this.pixel.value =
      (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / Math.max(1, height);
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.drawn.forEach(({ key, out, back }, i) => {
      const phase = this.phases.get(key);
      if (phase !== undefined) {
        phase.out += still ? 0 : out * seconds;
        phase.back += still ? 0 : back * seconds;
        // Only the part after the point matters, and small numbers stay exact.
        this.lights.setXY(i, out > 0 ? phase.out % 1 : SILENT, back > 0 ? phase.back % 1 : SILENT);
      }
    });
    this.lights.needsUpdate = true;
  }
}

/** Those that are drawn: of each kind the ones with the most connections. */
export const shownRoads = (roads: readonly Road[]): Road[] =>
  ROAD_KINDS.flatMap((kind) =>
    roads
      .filter((road) => road.kind === kind)
      .sort((a, b) => b.count - a.count)
      .slice(0, MAX_ROADS),
  );
