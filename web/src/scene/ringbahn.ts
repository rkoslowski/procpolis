import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { Point, Terrain } from '../layout/terrain';
import { DAY } from './kit/material';

// The Ringbahn (ADR 0037): the circle line around the inner city, on a viaduct of brick like that of the Stadtbahn. Trains
// run on it in both directions. In units of the city: one is two meters.

/** The height of the tracks, half of the width of the viaduct, and where the middle of a track is. */
const TRACK = 4;
const HALF = 3.1;
const LANE = 1.35;
/** How deep its piers reach: down to the river bed. */
const FOOT = -1.6;
const TRAINS = 10;
const CARS = 4;
const CAR = { length: 9, gap: 0.5, width: 1.5, height: 1.9 } as const;
/** In units per second: about 60 km/h. */
const PACE = 8;

const painted = (geometry: THREE.BufferGeometry, hex: string, shine = 0): THREE.BufferGeometry => {
  const plain = geometry.index === null ? geometry : geometry.toNonIndexed();
  const count = plain.getAttribute('position').count;
  const { r, g, b } = new THREE.Color(hex);
  plain.setAttribute(
    'color',
    new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b]).flat(), 3),
  );
  plain.setAttribute('shine', new THREE.Float32BufferAttribute(new Array(count).fill(shine), 1));
  plain.deleteAttribute('uv');
  return plain;
};

const box = (
  [x0, x1]: readonly [number, number],
  [y0, y1]: readonly [number, number],
  [z0, z1]: readonly [number, number],
): THREE.BufferGeometry =>
  new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate(
    (x0 + x1) / 2,
    (y0 + y1) / 2,
    (z0 + z1) / 2,
  );

/** One arch of the viaduct, one unit long along x. It is stretched to the distance of two points. */
function archModel(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.51, FOOT);
  shape.lineTo(-0.51, TRACK - 0.3);
  shape.lineTo(0.51, TRACK - 0.3);
  shape.lineTo(0.51, FOOT);
  shape.lineTo(0.36, FOOT);
  // The opening, a half circle on two straight sides.
  const spring = TRACK - 2.6;
  shape.lineTo(0.36, spring);
  for (let i = 1; i < 8; i++) {
    const a = (i / 8) * Math.PI;
    shape.lineTo(0.36 * Math.cos(a), spring + 1.7 * Math.sin(a));
  }
  shape.lineTo(-0.36, spring);
  shape.lineTo(-0.36, FOOT);
  const wall = new THREE.ExtrudeGeometry(shape, { depth: 2 * HALF, bevelEnabled: false });
  wall.translate(0, 0, -HALF);
  const rail = (z: number): THREE.BufferGeometry =>
    painted(box([-0.51, 0.51], [TRACK, TRACK + 0.08], [z - 0.06, z + 0.06]), '#8d8a86');
  return mergeGeometries([
    painted(wall, '#8c5140'),
    painted(box([-0.51, 0.51], [TRACK - 0.3, TRACK], [-HALF - 0.15, HALF + 0.15]), '#a59a86'),
    painted(box([-0.51, 0.51], [TRACK, TRACK + 0.05], [-HALF + 0.5, HALF - 0.5]), '#5b5249'),
    ...[-1, 1].map((side) =>
      painted(
        box(
          [-0.51, 0.51],
          [TRACK, TRACK + 0.45],
          [side * (HALF - 0.05) - 0.1, side * (HALF - 0.05) + 0.1],
        ),
        '#a59a86',
      ),
    ),
    ...[-1, 1].flatMap((side) => [rail(side * LANE - 0.36), rail(side * LANE + 0.36)]),
  ]);
}

/** A car in the colors of the S-Bahn: red below, ocher around the windows. */
function carModel(): THREE.BufferGeometry {
  const { length, width, height } = CAR;
  const x: [number, number] = [-length / 2, length / 2];
  const z: [number, number] = [-width / 2, width / 2];
  const low = 0.25;
  const windows = [0.95, 1.5] as const;
  return mergeGeometries([
    painted(box([x[0] + 0.4, x[1] - 0.4], [0, low], [z[0] + 0.2, z[1] - 0.2]), '#2b2b2d'),
    painted(box(x, [low, windows[0]], z), '#8f2318'),
    painted(box(x, [windows[0], height - 0.15], z), '#d9a13a'),
    painted(
      box([x[0] + 0.3, x[1] - 0.3], [height - 0.15, height], [z[0] + 0.12, z[1] - 0.12]),
      '#77736c',
    ),
    ...[-1, 1].flatMap((side) =>
      Array.from({ length: 6 }, (_, i) => {
        const at = x[0] + ((i + 0.5) * length) / 6;
        const wall = (side * width) / 2;
        return painted(
          box([at - 0.5, at + 0.5], [windows[0] + 0.05, windows[1]], [wall - 0.03, wall + 0.03]),
          '#2f3a42',
          1,
        );
      }),
    ),
  ]);
}

export class Ringbahn {
  readonly group = new THREE.Group();
  private readonly material = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly arch = archModel();
  private viaduct: THREE.InstancedMesh | null = null;
  private readonly trains: THREE.InstancedMesh;
  private line: readonly Point[] = [];
  /** How long the line is, and how far the trains have come on it. */
  private whole = 0;
  private way = 0;
  private before = 0;

  constructor() {
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.day = DAY;
      shader.vertexShader =
        `attribute float shine;\nvarying float vShine;\n${shader.vertexShader}`.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvShine = shine;',
        );
      shader.fragmentShader =
        `uniform float day;\nvarying float vShine;\n${shader.fragmentShader}`.replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.84, 0.55) * vShine * (1.0 - day);',
        );
    };
    this.trains = new THREE.InstancedMesh(carModel(), this.material, TRAINS * CARS);
    this.trains.frustumCulled = false;
    this.group.add(this.trains);
    this.group.visible = false;
  }

  show({ ring }: Terrain): void {
    this.line = ring;
    this.group.visible = ring.length > 0;
    if (this.viaduct !== null) {
      this.group.remove(this.viaduct);
      this.viaduct.dispose();
      this.viaduct = null;
    }
    if (ring.length === 0) {
      return;
    }
    const viaduct = new THREE.InstancedMesh(this.arch, this.material, ring.length);
    viaduct.castShadow = true;
    viaduct.receiveShadow = true;
    const matrix = new THREE.Matrix4();
    const scale = new THREE.Matrix4();
    this.whole = 0;
    ring.forEach((from, i) => {
      const to = ring[(i + 1) % ring.length] ?? from;
      const length = Math.hypot(to.x - from.x, to.z - from.z);
      this.whole += length;
      matrix
        .makeRotationY(-Math.atan2(to.z - from.z, to.x - from.x))
        .multiply(scale.makeScale(length, 1, 1))
        .setPosition((from.x + to.x) / 2, 0, (from.z + to.z) / 2);
      viaduct.setMatrixAt(i, matrix);
    });
    this.viaduct = viaduct;
    this.group.add(viaduct);
    this.place();
  }

  animate(now: number): void {
    const elapsed = Math.min(100, now - this.before);
    this.before = now;
    if (this.line.length === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    this.way += (elapsed / 1000) * PACE;
    this.place();
  }

  /** Puts all cars where they are now. Every other train runs the other way, on the other track. */
  private place(): void {
    const matrix = new THREE.Matrix4();
    for (let train = 0; train < TRAINS; train++) {
      const way = train % 2 === 0 ? 1 : -1;
      const start = (train / TRAINS) * this.whole + way * this.way;
      for (let car = 0; car < CARS; car++) {
        const at = start - way * car * (CAR.length + CAR.gap);
        const [x, z, angle] = this.pointAt(at);
        matrix
          .makeRotationY(-angle)
          .setPosition(
            x - way * LANE * Math.sin(angle),
            TRACK + 0.08,
            z + way * LANE * Math.cos(angle),
          );
        this.trains.setMatrixAt(train * CARS + car, matrix);
      }
    }
    this.trains.instanceMatrix.needsUpdate = true;
  }

  /** Where the line is after so many units, and its direction there. */
  private pointAt(way: number): readonly [x: number, z: number, angle: number] {
    const { line, whole } = this;
    const count = line.length;
    const at = ((((way / whole) % 1) + 1) % 1) * count;
    const i = Math.floor(at);
    const point = (k: number): Point => line[(k + count) % count] ?? { x: 0, z: 0 };
    const [from, to, after, last] = [point(i), point(i + 1), point(i + 2), point(i - 1)];
    const t = at - i;
    // Its direction turns evenly from one point to the next.
    const dx = (to.x - last.x) * (1 - t) + (after.x - from.x) * t;
    const dz = (to.z - last.z) * (1 - t) + (after.z - from.z) * t;
    return [from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t, Math.atan2(dz, dx)];
  }
}
