import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { LAMP_STEP, lampsOn } from '../layout/lamps';
import type { CityLayout, Street } from '../layout/treemap';
import { DAY, NOISE } from './kit/material';
import { pulled } from './parks';

/** How high the asphalt lies above the ground of its folder. */
const RAISED = 0.04;
/** Lamps are drawn up to this distance, and never more than so many. */
const LAMP_REACH = 380;
const LAMPS = 1500;
const LAMP_HEIGHT = 3.4;

/** Asphalt with a dashed line in the middle, and at night the light of its lamps. */
function asphalt(): THREE.Material {
  const material = new THREE.MeshLambertMaterial({ color: '#4c4c4f', ...pulled(1) });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.day = DAY;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec2 vRoad;
flat varying vec2 vRoadSize;
varying vec2 vRoadAt;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
vec2 size = vec2(instanceMatrix[0][0], instanceMatrix[2][2]);
bool isAlongX = size.x > size.y;
// Along the street from its beginning, and across it from its middle.
vRoad = isAlongX ? vec2(position.x * size.x, (position.z - 0.5) * size.y) : vec2(position.z * size.y, (position.x - 0.5) * size.x);
vRoadSize = isAlongX ? size : size.yx;
vRoadAt = instanceMatrix[3].xz + position.xz * size;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float day;
varying vec2 vRoad;
flat varying vec2 vRoadSize;
varying vec2 vRoadAt;
${NOISE}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
vec2 pixel = max(fwidth(vRoad), vec2(1e-4));
float wide = max(pixel.x, pixel.y);
if (wide < 6.0) diffuseColor.rgb *= 0.88 + 0.24 * clouds(vRoadAt * 0.3);
float toEnd = min(vRoad.x, vRoadSize.x - vRoad.x);
float dash = fract(vRoad.x / 4.5);
float on = smoothstep(0.0, pixel.x / 4.5, dash) * (1.0 - smoothstep(0.42, 0.42 + pixel.x / 4.5, dash));
on = mix(on, 0.42, smoothstep(1.0, 3.0, pixel.x));
// Never thinner than a pixel, but then fainter.
float line = max(0.09, pixel.y * 0.5);
float paintAt = (1.0 - smoothstep(line, line + pixel.y, abs(vRoad.y))) * min(1.0, 0.09 / line * 1.5);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.71, 0.67), on * paintAt * step(4.0, toEnd));
vec3 lampGlow = vec3(0.0);
if (day < 1.0) {
  float n = floor(vRoad.x / LAMP_STEP);
  float side = mod(n, 2.0) < 0.5 ? 1.0 : -1.0;
  vec2 to = vec2(vRoad.x - (n + 0.5) * LAMP_STEP, vRoad.y - side * vRoadSize.y * 0.5);
  float pool = mix(exp(-dot(to, to) / 9.0), 0.17, smoothstep(2.0, 7.0, wide));
  lampGlow = vec3(1.0, 0.8, 0.52) * pool * 0.3 * (1.0 - day);
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * mix(vec3(0.05, 0.065, 0.11), vec3(0.17, 0.18, 0.2), day) + lampGlow;`,
      );
    shader.defines = { ...shader.defines, LAMP_STEP: LAMP_STEP.toFixed(1) };
  };
  return material;
}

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

/** The streets between the large parts of folders, with lamps along those nearby. */
export class Streets {
  readonly group = new THREE.Group();
  private readonly plane = new THREE.PlaneGeometry(1, 1)
    .rotateX(-Math.PI / 2)
    .translate(0.5, 0, 0.5);
  private readonly asphalt = asphalt();
  private roads: THREE.InstancedMesh | null = null;
  private readonly lamps: THREE.InstancedMesh;
  private streets: readonly Street[] = [];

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
    this.lamps = new THREE.InstancedMesh(lampModel(), material, LAMPS);
    this.lamps.frustumCulled = false;
    this.lamps.count = 0;
    this.group.add(this.lamps);
  }

  show(layout: CityLayout): void {
    this.streets = [...layout.streets.values()].flat();
    const { streets } = this;
    if (this.roads === null || streets.length > this.roads.instanceMatrix.count) {
      if (this.roads !== null) {
        this.group.remove(this.roads);
        this.roads.dispose();
      }
      this.roads = new THREE.InstancedMesh(
        this.plane,
        this.asphalt,
        Math.ceil(streets.length * 1.25),
      );
      this.roads.frustumCulled = false;
      this.roads.receiveShadow = true;
      this.group.add(this.roads);
    }
    const { roads } = this;
    const matrix = new THREE.Matrix4();
    streets.forEach(({ x, z, width, depth, base }, i) => {
      roads.setMatrixAt(i, matrix.makeScale(width, 1, depth).setPosition(x, base + RAISED, z));
    });
    roads.count = streets.length;
    roads.instanceMatrix.needsUpdate = true;
  }

  /** Puts lamps along the streets around the camera. */
  light({ x, y, z }: THREE.Vector3): void {
    const found = lampsOn(this.streets, { x, y, z }, LAMP_REACH, LAMPS);
    const matrix = new THREE.Matrix4();
    found.forEach((lamp, i) => {
      matrix.makeScale(LAMP_HEIGHT, LAMP_HEIGHT, LAMP_HEIGHT).setPosition(lamp.x, lamp.y, lamp.z);
      this.lamps.setMatrixAt(i, matrix);
    });
    this.lamps.count = found.length;
    this.lamps.visible = found.length > 0;
    this.lamps.instanceMatrix.needsUpdate = true;
  }
}
