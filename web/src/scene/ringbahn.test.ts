import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';

import { Terrain } from '../layout/terrain';
import { CARS, Ringbahn } from './ringbahn';

function withMotion(isReduced: boolean): void {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: isReduced }) });
}
afterEach(() => vi.unstubAllGlobals());

/** The cars that are drawn. */
const carsOf = ({ group }: Ringbahn): THREE.InstancedMesh =>
  group.children[0] as THREE.InstancedMesh;

function run(line: Ringbahn, seconds: number): void {
  for (let now = 0; now <= seconds * 1000; now += 50) {
    line.animate(now);
  }
}

it('has as many trains as the load says, and lets them come and go', () => {
  withMotion(false);
  const line = new Ringbahn();
  line.show(Terrain.for(1, 100_000, 100_000));
  run(line, 3);
  expect(carsOf(line).count).toBe(0);
  line.run(0.5);
  run(line, 3);
  expect(carsOf(line).count).toBe(10 * CARS);
  line.run(0.1);
  run(line, 3);
  expect(carsOf(line).count).toBe(2 * CARS);
});

it('shows the trains without moving them for whoever prefers less motion', () => {
  withMotion(true);
  const line = new Ringbahn();
  line.show(Terrain.for(1, 100_000, 100_000));
  line.run(0.5);
  line.animate(16);
  const before = carsOf(line).instanceMatrix.array.slice(0, 16);
  run(line, 3);
  expect(carsOf(line).count).toBe(10 * CARS);
  expect(carsOf(line).instanceMatrix.array.slice(0, 16)).toEqual(before);
});

it('is found by a ray, and has a name, only where there is a line', () => {
  withMotion(false);
  const line = new Ringbahn();
  const terrain = Terrain.for(1, 100_000, 100_000);
  const { x, z } = terrain.ring[40] ?? { x: 0, z: 0 };
  const down = (at: THREE.Vector3): THREE.Raycaster =>
    new THREE.Raycaster(at, new THREE.Vector3(0, -1, 0));
  line.show(terrain);
  line.group.updateMatrixWorld(true);
  expect(line.pick(down(new THREE.Vector3(x, 100, z)))).toBeCloseTo(96, 0);
  expect(line.pick(down(new THREE.Vector3(0, 100, 0)))).toBeNull();
  expect(line.labels).toHaveLength(2);
  line.show(Terrain.for(0, 500, 500));
  expect(line.pick(down(new THREE.Vector3(x, 100, z)))).toBeNull();
  expect(line.labels).toEqual([]);
});
