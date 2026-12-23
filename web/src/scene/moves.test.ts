import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import type { Move, Piece } from '../layout/civic-layout';
import { poseOf, Runners } from './moves';

const piece = (move?: Move, place = 'a'): Piece => ({
  quarter: 'Test',
  model: 'steam',
  box: { x: 10, z: 20, width: 2, depth: 2, base: 5, height: 4 },
  place,
  ...(move && { move }),
});
/** Where a point of the unit cube goes. */
const at = (one: Piece, phase: number, x: number, y: number, z: number): number[] =>
  new THREE.Vector3(x, y, z)
    .applyMatrix4(poseOf(one, phase, new THREE.Matrix4()))
    .toArray()
    .map((value) => Math.round(value * 1e6) / 1e6 + 0);

describe('poseOf', () => {
  it('fills the box while nothing moves', () => {
    expect(at(piece(), 0, 0, 0, 0)).toEqual([10, 5, 20]);
    expect(at(piece(), 0, 1, 1, 1)).toEqual([12, 9, 22]);
  });

  it('keeps the middle of a wheel and the crown of a bell where they are', () => {
    const wheel = piece({ kind: 'spin', pace: 1 });
    const bell = piece({ kind: 'swing', pace: 1, reach: 0.3 });
    for (const phase of [0, 0.2, 0.7]) {
      expect(at(wheel, phase, 0.5, 0.5, 0.5)).toEqual([11, 7, 21]);
      expect(at(bell, phase, 0.5, 1, 0.5)).toEqual([11, 9, 21]);
    }
    expect(at(wheel, 0.25, 0.5, 1, 0.5)).toEqual([13, 7, 21]); // clockwise
    expect(at(bell, 0, 0.5, 0, 0.5)[0]).toBeCloseTo(12.18, 2);
    expect(at(bell, 0.5, 0.5, 0, 0.5)[0]).toBeCloseTo(9.82, 2);
  });

  it('turns a turntable around its middle, and keeps its height', () => {
    const table = piece({ kind: 'turn', pace: 1 });
    for (const phase of [0, 0.25, 0.8]) {
      expect(at(table, phase, 0.5, 1, 0.5)).toEqual([11, 9, 21]);
    }
    expect(at(table, 0.5, 0, 0, 0.5)).toEqual([12, 5, 21]);
  });

  it('drives to and fro, flows to the back, and rises', () => {
    const middle = (move: Move, phase: number) => at(piece(move), phase, 0.5, 0, 0.5);
    const drive: Move = { kind: 'drive', pace: 1, reach: 6 };
    expect([0, 0.25, 0.5].map((phase) => middle(drive, phase)[0])).toEqual([17, 11, 5]);
    const flow: Move = { kind: 'flow', pace: 1, reach: 4 };
    expect([0, 0.5].map((phase) => middle(flow, phase)[2])).toEqual([23, 21]);
    const rise: Move = { kind: 'rise', pace: 1, reach: 10 };
    const heights = [0, 0.5, 0.9].map((phase) => middle(rise, phase)[1] ?? 0);
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
  });

  it('drives a round trip with its front ahead, and ends where it began', () => {
    const path = [
      [0, 0],
      [0, 4],
      [4, 4],
      [4, 0],
    ] as const;
    const van = piece({ kind: 'round', pace: 1, path });
    const middle = (phase: number) => at(van, phase, 0.5, 0, 0.5);
    expect(middle(0)).toEqual([11, 5, 21]);
    expect(middle(0.25)).toEqual([11, 5, 25]);
    expect(middle(0.625)).toEqual([15, 5, 23]);
    expect(middle(1)).toEqual(middle(0));
    // Between the second and the third point it goes to the east, and so does its front.
    expect(at(van, 0.375, 0.5, 0, 1)[0]).toBeGreaterThan(middle(0.375)[0] ?? Infinity);
  });

  it('keeps the foot of a flame where it is, and ends a round as it began', () => {
    const flame = piece({ kind: 'flicker', pace: 1 });
    const tips = [0, 0.1, 0.3, 0.6].map((phase) => {
      expect(at(flame, phase, 0.5, 0, 0.5)).toEqual([11, 5, 21]);
      return at(flame, phase, 0.5, 1, 0.5)[1];
    });
    expect(new Set(tips).size).toBe(4);
    expect(at(flame, 1, 1, 1, 1)).toEqual(at(flame, 0, 1, 1, 1));
  });
});

describe('Runners', () => {
  const run = (runners: Runners, ms: number) => {
    for (let i = 0; i < ms / 10; i++) {
      runners.advance(10);
    }
  };

  it('goes on from where it was when the pace changes, and comes to a stop', () => {
    const runners = new Runners();
    const [fast, still] = [1, 0].map((pace) => piece({ kind: 'spin', pace }));
    if (fast === undefined || still === undefined) {
      throw new Error('no pieces');
    }
    runners.set([fast]);
    run(runners, 300);
    const before = runners.phaseOf(fast);
    expect(before).toBeCloseTo(0.3);
    runners.set([still]);
    expect(runners.phaseOf(still)).toBe(before);
    run(runners, 20_000);
    const after = runners.phaseOf(still);
    run(runners, 1000);
    expect(runners.phaseOf(still)).toBeCloseTo(after);
  });

  it('finishes a round trip before it stops, and then waits at home', () => {
    const runners = new Runners();
    const path = [
      [0, 0],
      [0, 1],
    ] as const;
    const [busy, idle] = [0.5, 0].map((pace) => piece({ kind: 'round', pace, path }));
    if (busy === undefined || idle === undefined) {
      throw new Error('no pieces');
    }
    runners.set([busy]);
    run(runners, 400);
    runners.set([idle]);
    run(runners, 400);
    expect(runners.phaseOf(idle)).toBeGreaterThan(0.3); // still on its way
    run(runners, 40_000);
    expect(runners.phaseOf(idle)).toBe(0);
    runners.set([busy]);
    run(runners, 2000);
    expect(runners.phaseOf(busy)).toBeGreaterThan(0);
  });

  it('moves the parts of one thing together, and forgets what is gone', () => {
    const runners = new Runners();
    const car = piece({ kind: 'drive', pace: 0.5, reach: 1 });
    runners.set([car]);
    run(runners, 200);
    const light = { ...car, model: 'locomotive' as const };
    runners.set([car, light]);
    expect(runners.phaseOf(light)).toBe(runners.phaseOf(car));
    runners.set([]);
    runners.set([car]);
    expect(runners.phaseOf(car)).toBe(0);
  });

  it('skips a long pause', () => {
    const runners = new Runners();
    const wheel = piece({ kind: 'spin', pace: 1 });
    runners.set([wheel]);
    runners.advance(60_050);
    expect(runners.phaseOf(wheel)).toBeCloseTo(0.1);
  });
});
