import * as THREE from 'three';

import type { LandmarkModel, Piece } from '../layout/civic-layout';
import { buildLandmark } from './kit';
import { DAY, houseMaterial } from './kit/material';

/** Color and strength for the attribute `state` of the house material: over 1, it shines. */
export type Tint = readonly [color: THREE.Color, strength: number];

const HOUSE = houseMaterial();
const SEE_THROUGH = {
  glass: new THREE.MeshStandardMaterial({
    color: 0xa9c4cc,
    depthWrite: false, // or the glass in front would hide that behind it
    opacity: 0.3,
    roughness: 0.08,
    side: THREE.DoubleSide,
    transparent: true,
  }),
  // Milk glass: the panes of the Gasometer have to be seen through its frame.
  milk: new THREE.MeshStandardMaterial({
    color: 0xe6f1f0,
    depthWrite: false,
    opacity: 0.42,
    roughness: 0.25,
    side: THREE.DoubleSide,
    transparent: true,
  }),
  steam: new THREE.MeshLambertMaterial({
    color: 0xf4f6f7,
    depthWrite: false,
    emissive: 0x8d9296, // light goes through it, so its shadow side is bright too
    opacity: 0.75,
    transparent: true,
  }),
};

// Puffs of steam have no edge: they fade where their surface turns away.
SEE_THROUGH.steam.onBeforeCompile = (shader) => {
  shader.uniforms.day = DAY;
  shader.fragmentShader = `uniform float day;\n${shader.fragmentShader}`.replace(
    '#include <opaque_fragment>',
    `diffuseColor.a *= smoothstep(0.05, 0.95, dot(normal, normalize(vViewPosition)));
outgoingLight *= mix(0.25, 1.0, day);
#include <opaque_fragment>`,
  );
};

/**
 * The models of a quarter with a landmark (ADR 0033): one InstancedMesh per model and level of detail. There are
 * few enough of them that the whole quarter changes its level at once.
 */
export class Pieces {
  readonly group = new THREE.Group();
  private readonly levels = [new THREE.Group(), new THREE.Group()] as const;
  private readonly batches = new Map<string, THREE.InstancedMesh>();
  private pieces: readonly Piece[] = [];
  private isDetailed = false;
  /** What was drawn last, to find out whether shadows are different now. */
  private drawn = '';

  constructor() {
    this.group.add(...this.levels);
    this.setDetailed(false);
  }

  /** Returns whether something has moved. */
  show(pieces: readonly Piece[], tintOf: (piece: Piece) => Tint | null): boolean {
    this.pieces = pieces;
    this.fill(tintOf);
    const drawn = pieces
      .filter(({ model, lit }) => lit !== true && model !== 'steam') // light and steam have no shadow
      .map(({ model, box }) => `${model} ${String(box.x)} ${String(box.z)} ${String(box.height)}`)
      .join();
    const moved = drawn !== this.drawn;
    this.drawn = drawn;
    return moved;
  }

  /** Returns whether that is new. */
  setDetailed(isDetailed: boolean): boolean {
    const isNew = isDetailed !== this.isDetailed;
    this.isDetailed = isDetailed;
    this.levels[0].visible = !isDetailed;
    this.levels[1].visible = isDetailed;
    return isNew;
  }

  /** Writes all of them, in both levels. */
  fill(tintOf: (piece: Piece) => Tint | null): void {
    const byModel = new Map<LandmarkModel, Piece[]>();
    for (const piece of this.pieces) {
      const same = byModel.get(piece.model);
      if (same === undefined) {
        byModel.set(piece.model, [piece]);
      } else {
        same.push(piece);
      }
    }
    for (const [key, mesh] of this.batches) {
      mesh.visible = byModel.has(key.slice(1) as LandmarkModel);
    }
    const matrix = new THREE.Matrix4();
    const turned = new THREE.Matrix4();
    for (const [model, pieces] of byModel) {
      for (const level of [0, 1] as const) {
        const mesh = this.batch(model, level, pieces.length);
        const state = mesh.geometry.getAttribute('state') as THREE.InstancedBufferAttribute;
        mesh.count = pieces.length;
        pieces.forEach((piece, i) => {
          const { box, turn = 0, lean = 0 } = piece;
          // The unit cube around its own middle, turned, then to where it stands.
          matrix.makeScale(box.width, box.height, box.depth);
          matrix.setPosition(-box.width / 2, -box.height / 2, -box.depth / 2);
          matrix.premultiply(turned.makeRotationZ(lean).setPosition(0, box.height / 2, 0));
          matrix.premultiply(
            turned
              .makeRotationY(turn)
              .setPosition(box.x + box.width / 2, box.base, box.z + box.depth / 2),
          );
          mesh.setMatrixAt(i, matrix);
          const [color, strength] = tintOf(piece) ?? [null, 0];
          state.setXYZW(i, color?.r ?? 0, color?.g ?? 0, color?.b ?? 0, strength);
        });
        mesh.instanceMatrix.needsUpdate = true;
        state.needsUpdate = true;
      }
    }
  }

  private batch(model: LandmarkModel, level: 0 | 1, count: number): THREE.InstancedMesh {
    const key = `${String(level)}${model}`;
    const old = this.batches.get(key);
    if (old !== undefined && old.instanceMatrix.count >= count) {
      return old;
    }
    if (old !== undefined) {
      this.levels[level].remove(old);
      old.dispose();
      old.geometry.dispose();
    }
    const { geometry, made } = buildLandmark(model, level === 1);
    const capacity = Math.ceil(count * 1.25);
    geometry.setAttribute(
      'state',
      new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4),
    );
    const mesh = new THREE.InstancedMesh(
      geometry,
      made === undefined ? HOUSE : SEE_THROUGH[made],
      capacity,
    );
    mesh.frustumCulled = false; // its bounds would have to follow every change
    mesh.castShadow = made === undefined;
    mesh.receiveShadow = made === undefined;
    this.levels[level].add(mesh);
    this.batches.set(key, mesh);
    return mesh;
  }
}
