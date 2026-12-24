import * as THREE from 'three';

import { GROVE, woodsAround, type Extent, type Grove } from '../layout/surroundings';
import { NOISE } from './kit/material';
import { grove } from './kit/park';

/** Below the lowest folders, or both would flicker from far away. */
const LEVEL = -1.5;
/** Of the trees, about 14 m. */
const HEIGHT = 7;

/** Meadows, fields and woods, painted by a map of where the woods are. They fade out in the haze. */
export class Surroundings {
  readonly group = new THREE.Group();
  private readonly woods = { value: null as THREE.DataTexture | null };
  private readonly reach = { value: 1 };
  private readonly land: THREE.Mesh;
  private groves: THREE.InstancedMesh | null = null;
  private readonly model = grove();
  private readonly leaves = new THREE.MeshLambertMaterial({
    color: '#a9b59a', // darker than the trees of the city, as woods are
    vertexColors: true,
  });
  private shown = '';

  constructor() {
    const material = new THREE.MeshLambertMaterial({ color: '#6c8541' });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.woods = this.woods;
      shader.uniforms.reach = this.reach;
      shader.vertexShader = `varying vec2 vLand;\n${shader.vertexShader}`.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvLand = (modelMatrix * vec4(transformed, 1.0)).xz;',
      );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform sampler2D woods;
uniform float reach;
varying vec2 vLand;
${NOISE}`,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `#include <color_fragment>
float pixel = max(length(dFdx(vLand)), length(dFdy(vLand)));
// Dry and juicy meadows, larger the larger the land.
float wide = clouds(vLand / (reach * 0.05) + 40.0);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.29, 0.12), 0.5 * smoothstep(0.45, 0.75, wide));
float fine = 1.0 - smoothstep(6.0, 30.0, pixel);
diffuseColor.rgb *= 0.86 + 0.28 * mix(0.5, clouds(vLand * 0.05), fine);
vec2 onMap = vLand / (2.0 * reach) + 0.5;
float inside = step(max(abs(onMap.x - 0.5), abs(onMap.y - 0.5)), 0.5);
float dense = texture2D(woods, onMap).r * inside;
// The map is coarse, so its edges get frayed here.
dense = smoothstep(0.35, 0.65, dense + 0.35 * (mix(0.5, clouds(vLand * 0.035), fine) - 0.5));
float tops = mix(clouds(vLand * 0.012), noise(vLand * 0.2), 1.0 - smoothstep(1.0, 5.0, pixel));
vec3 trees = vec3(0.07, 0.13, 0.035) * (0.55 + 0.9 * tops);
diffuseColor.rgb = mix(diffuseColor.rgb, trees, dense * 0.92);`,
        );
    };
    this.land = new THREE.Mesh(new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2), material);
    this.land.position.y = LEVEL;
    this.land.receiveShadow = true;
    this.group.add(this.land);
  }

  /** Lays out the land around a city of this extent, `radius` wide. */
  show(extent: Extent, radius: number): void {
    const key = JSON.stringify([extent, radius]);
    if (key === this.shown) {
      return;
    }
    this.shown = key;
    this.land.scale.setScalar(radius);
    const { map, texels, reach, groves } = woodsAround(extent);
    this.woods.value?.dispose();
    const texture = new THREE.DataTexture(map, texels, texels, THREE.RedFormat);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    this.woods.value = texture;
    this.reach.value = reach;
    this.plant(groves);
  }

  private plant(groves: readonly Grove[]): void {
    if (this.groves === null || groves.length > this.groves.instanceMatrix.count) {
      if (this.groves !== null) {
        this.group.remove(this.groves);
        this.groves.dispose();
      }
      this.groves = new THREE.InstancedMesh(this.model, this.leaves, groves.length);
      this.groves.frustumCulled = false;
      this.group.add(this.groves);
    }
    const mesh = this.groves;
    const matrix = new THREE.Matrix4();
    const scale = new THREE.Vector3();
    groves.forEach(({ x, z, chance }, i) => {
      const high = HEIGHT * (0.8 + 0.4 * chance);
      matrix
        .makeRotationY(chance * 6.28)
        .scale(scale.set(GROVE, high, GROVE))
        .setPosition(x, LEVEL, z);
      mesh.setMatrixAt(i, matrix);
    });
    mesh.count = groves.length;
    mesh.instanceMatrix.needsUpdate = true;
  }
}
