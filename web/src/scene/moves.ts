import * as THREE from 'three';

import type { Move, Piece } from '../layout/civic-layout';

// How the pieces of the landmarks move (docs/visual-design.md): the kind says how, the data says how fast. Few enough
// of them move that the processor can place each one anew for every frame.

/** After this time, about two thirds of the way to a new pace: nothing starts or stops at once. */
const EASE_MS = 900;
/** A longer pause, such as a hidden tab, is skipped. */
const LONGEST_MS = 100;
/** How far puffs drift aside while they rise, compared with how high. */
const WIND = 0.25;
/** A puff is this small when it appears, and shrinks again in the last part of its way. */
const YOUNG = 0.55;
const FADES = 0.75;

/** What moves together: all parts of one kind at one place, such as the cars of a train. */
export const runnerOf = ({ place }: Piece, { kind }: Move): string => `${place ?? ''} ${kind}`;

/** How far each has come, so that a new pace or a new reading never makes anything jump. */
export class Runners {
  private readonly runners = new Map<string, { phase: number; pace: number; target: number }>();

  /** Takes over the paces of all that move now. The others are forgotten. */
  set(pieces: readonly Piece[]): void {
    const known = new Set<string>();
    for (const piece of pieces) {
      if (piece.move === undefined) {
        continue;
      }
      const key = runnerOf(piece, piece.move);
      known.add(key);
      const runner = this.runners.get(key);
      if (runner === undefined) {
        this.runners.set(key, { phase: 0, pace: piece.move.pace, target: piece.move.pace });
      } else {
        runner.target = piece.move.pace;
      }
    }
    for (const key of this.runners.keys()) {
      if (!known.has(key)) {
        this.runners.delete(key);
      }
    }
  }

  advance(elapsedMs: number): void {
    const elapsed = Math.min(LONGEST_MS, elapsedMs);
    for (const runner of this.runners.values()) {
      runner.pace += (runner.target - runner.pace) * (1 - Math.exp(-elapsed / EASE_MS));
      runner.phase = (runner.phase + (runner.pace * elapsed) / 1000) % 1;
    }
  }

  /** From 0 to 1: where in its round a piece is. */
  phaseOf(piece: Piece): number {
    const { move } = piece;
    return move === undefined
      ? 0
      : ((this.runners.get(runnerOf(piece, move))?.phase ?? 0) + (move.start ?? 0)) % 1;
  }
}

const step = new THREE.Matrix4();

/** Where a piece is at a moment of its round: moves the unit cube with its corner at the origin there. */
export function poseOf(piece: Piece, phase: number, matrix: THREE.Matrix4): THREE.Matrix4 {
  const { box, turn = 0, lean = 0, move } = piece;
  const reach = move?.reach ?? 0;
  const wave = Math.cos(2 * Math.PI * phase);
  let [x, y, z, size, angle] = [0, 0, 0, 1, lean];
  let around = turn;
  let pivot = box.height / 2;
  switch (move?.kind) {
    case 'spin':
      angle -= 2 * Math.PI * phase;
      break;
    case 'turn':
      around -= 2 * Math.PI * phase;
      break;
    case 'swing':
      angle += reach * wave;
      pivot = box.height;
      break;
    case 'drive':
      x = reach * wave;
      break;
    case 'flow':
      z = reach * (0.5 - phase);
      break;
    case 'rise':
      y = reach * phase;
      x = y * WIND;
      size = YOUNG + (1 - YOUNG) * Math.min(1, phase / FADES);
      size *= Math.min(1, (1 - phase) / (1 - FADES));
      break;
    default: // it stands still, or only its light changes
  }
  size = Math.max(size, 1e-3); // a matrix of zeros can't be turned around for the light
  // The unit cube around its pivot, turned, then to where it stands.
  matrix.makeScale(box.width * size, box.height * size, box.depth * size);
  matrix.setPosition((-box.width / 2) * size, -pivot * size, (-box.depth / 2) * size);
  matrix.premultiply(step.makeRotationZ(angle).setPosition(x, pivot + y, z));
  return matrix.premultiply(
    step.makeRotationY(around).setPosition(box.x + box.width / 2, box.base, box.z + box.depth / 2),
  );
}
