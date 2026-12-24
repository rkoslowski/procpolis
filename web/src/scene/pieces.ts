import * as THREE from 'three';

import type { LandmarkModel, Piece } from '../layout/civic-layout';
import { buildLandmark } from './kit';
import { DAY, houseMaterial } from './kit/material';
import { poseOf, Runners } from './moves';

/** Color and strength for the attribute `state` of the house material: over 1, it shines. */
export type Tint = readonly [color: THREE.Color, strength: number];

/** A lamp that is off for a moment. */
const DARK = 0.3;

/** Puffs have no edge: they fade where their surface turns away. */
function puffs(color: number, emissive: number): THREE.Material {
  const material = new THREE.MeshLambertMaterial({
    color,
    depthWrite: false,
    emissive,
    opacity: 0.75,
    transparent: true,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.day = DAY;
    shader.fragmentShader = `uniform float day;\n${shader.fragmentShader}`.replace(
      '#include <opaque_fragment>',
      `diffuseColor.a *= smoothstep(0.05, 0.95, dot(normal, normalize(vViewPosition)));
outgoingLight *= mix(0.25, 1.0, day);
#include <opaque_fragment>`,
    );
  };
  return material;
}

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
  // Light goes through steam, so its shadow side is bright too.
  steam: puffs(0xf4f6f7, 0x8d9296),
  smoke: puffs(0x4b4744, 0x1c1a19),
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
  private readonly runners = new Runners();
  /** What moves, with its number among the pieces of its model, and how strongly it shines. */
  private movers: { readonly piece: Piece; readonly i: number; readonly strength: number }[] = [];
  /** What was drawn last, to find out whether shadows are different now. */
  private drawn = '';

  constructor() {
    this.group.add(...this.levels);
    this.setDetailed(false);
  }

  /** Returns whether something has moved. */
  show(pieces: readonly Piece[], tintOf: (piece: Piece) => Tint | null): boolean {
    this.pieces = pieces;
    this.runners.set(pieces);
    this.fill(tintOf);
    const drawn = pieces
      // Light and steam have no shadow. shortcut: that of what moves stays as it was when shadows were drawn last;
      // give the landmarks a shadow map of their own if that ever shows.
      .filter(
        ({ model, lit }) =>
          lit !== true && model !== 'steam' && model !== 'smoke' && model !== 'van',
      )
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

  /** Moves what moves, in the level that can be seen. */
  animate(elapsedMs: number): void {
    if (this.movers.length === 0) {
      return;
    }
    this.runners.advance(elapsedMs);
    const matrix = new THREE.Matrix4();
    for (const { piece, i, strength } of this.movers) {
      const mesh = this.batches.get(`${this.isDetailed ? '1' : '0'}${piece.model}`);
      if (mesh === undefined) {
        continue;
      }
      const phase = this.runners.phaseOf(piece);
      if (piece.move?.kind === 'blink') {
        const state = mesh.geometry.getAttribute('state');
        state.setW(i, phase < 0.5 ? strength : DARK);
        state.needsUpdate = true;
      } else {
        mesh.setMatrixAt(i, poseOf(piece, phase, matrix));
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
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
    this.movers = [];
    for (const [model, pieces] of byModel) {
      for (const level of [0, 1] as const) {
        const mesh = this.batch(model, level, pieces.length);
        const state = mesh.geometry.getAttribute('state') as THREE.InstancedBufferAttribute;
        const lights = mesh.geometry.getAttribute('lit') as THREE.InstancedBufferAttribute;
        mesh.count = pieces.length;
        pieces.forEach((piece, i) => {
          mesh.setMatrixAt(i, poseOf(piece, this.runners.phaseOf(piece), matrix));
          const [color, strength] = tintOf(piece) ?? [null, 0];
          if (level === 0 && piece.move !== undefined) {
            this.movers.push({ piece, i, strength });
          }
          lights.setX(i, Math.min(0.99, piece.windows ?? 0));
          state.setXYZW(i, color?.r ?? 0, color?.g ?? 0, color?.b ?? 0, strength);
        });
        mesh.instanceMatrix.needsUpdate = true;
        state.needsUpdate = true;
        lights.needsUpdate = true;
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
    geometry.setAttribute('lit', new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1));
    const mesh = new THREE.InstancedMesh(
      geometry,
      made === undefined ? HOUSE : SEE_THROUGH[made],
      capacity,
    );
    mesh.frustumCulled = false; // its bounds would have to follow every change
    // Shadows are drawn once, and a van would leave its own behind.
    mesh.castShadow = made === undefined && model !== 'van';
    mesh.receiveShadow = made === undefined;
    this.levels[level].add(mesh);
    this.batches.set(key, mesh);
    return mesh;
  }
}
