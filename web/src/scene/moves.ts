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

/** Rounds per second of what only wants to get home. */
const HOMEWARD = 0.03;

/** What moves together: all parts of one kind at one place, such as the cars of a train. */
export const runnerOf = ({ place }: Piece, { kind }: Move): string => `${place ?? ''} ${kind}`;

interface Runner {
  phase: number;
  pace: number;
  target: number;
  /** Whether it stops only where it started. */
  readonly goesHome: boolean;
}

/** How far each has come, so that a new pace or a new reading never makes anything jump. */
export class Runners {
  private readonly runners = new Map<string, Runner>();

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
        const { pace, kind } = piece.move;
        this.runners.set(key, { phase: 0, pace, target: pace, goesHome: kind === 'round' });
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
      if (runner.goesHome && runner.target === 0) {
        const next = runner.phase + (Math.max(HOMEWARD, runner.pace) * elapsed) / 1000;
        const isHome = runner.phase === 0 || next >= 1;
        runner.phase = isHome ? 0 : next;
        runner.pace = isHome ? 0 : runner.pace;
        continue;
      }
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

/** How far something looks ahead and back on its way to know its direction, in points of the path. */
const LOOK = 1.2;
/** Where something is on a closed path, from 0 to 1. */
function along(path: NonNullable<Move['path']>, phase: number): readonly [number, number] {
  const at = (((phase % 1) + 1) % 1) * path.length;
  const i = Math.floor(at) % path.length;
  const [x0, z0] = path[i] ?? [0, 0];
  const [x1, z1] = path[(i + 1) % path.length] ?? [0, 0];
  return [x0 + (x1 - x0) * (at % 1), z0 + (z1 - z0) * (at % 1)];
}

/** Where a piece is at a moment of its round: moves the unit cube with its corner at the origin there. */
export function poseOf(piece: Piece, phase: number, matrix: THREE.Matrix4): THREE.Matrix4 {
  const { box, turn = 0, lean = 0, move } = piece;
  const reach = move?.reach ?? 0;
  const wave = Math.cos(2 * Math.PI * phase);
  let [x, y, z, size, angle] = [0, 0, 0, 1, lean];
  let around = turn;
  let pivot = box.height / 2;
  let [wide, high] = [1, 1];
  let away: readonly [number, number] = [0, 0];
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
    case 'flicker':
      // Whole numbers of waves, so that a round ends as it began.
      high = 1 + 0.16 * wave + 0.1 * Math.sin(6 * Math.PI * phase + 1);
      wide = 1 - 0.09 * wave + 0.07 * Math.sin(10 * Math.PI * phase);
      angle += 0.07 * Math.sin(4 * Math.PI * phase);
      pivot = 0;
      break;
    case 'round':
      if (move.path !== undefined && move.path.length > 0) {
        // Its front looks along the way.
        const look = LOOK / move.path.length;
        const [ahead, behind] = [along(move.path, phase + look), along(move.path, phase - look)];
        away = along(move.path, phase);
        around = Math.atan2(ahead[0] - behind[0], ahead[1] - behind[1]);
      }
      break;
    default: // it stands still, or only its light changes
  }
  size = Math.max(size, 1e-3); // a matrix of zeros can't be turned around for the light
  // The unit cube around its pivot, turned, then to where it stands.
  const [w, h, d] = [box.width * size * wide, box.height * size * high, box.depth * size * wide];
  matrix.makeScale(w, h, d);
  matrix.setPosition(-w / 2, -pivot * size, -d / 2);
  matrix.premultiply(step.makeRotationZ(angle).setPosition(x, pivot + y, z));
  return matrix.premultiply(
    step
      .makeRotationY(around)
      .setPosition(box.x + box.width / 2 + away[0], box.base, box.z + box.depth / 2 + away[1]),
  );
}
