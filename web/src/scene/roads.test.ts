import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';

import { lightsPerSecond, Roads } from './roads';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('has more lights for more traffic, and none without', () => {
  expect(lightsPerSecond(0)).toBe(0);
  const some = [1, 1e3, 1e6, 1e9].map(lightsPerSecond);
  expect(some).toEqual([...some].sort((a, b) => a - b));
  expect(some[3]).toBeLessThan(4);
});

it('has no lights in a direction in which nothing flows', () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  const roads = new Roads();
  const box = { x: 0, z: 0, width: 1, depth: 1, base: 0, height: 1 };
  roads.show(
    [{ kind: 'network', to: 1, count: 1, pipes: 0, sent: 1000, received: 0 }],
    box,
    () => box,
  );
  roads.animate(50, null, new THREE.PerspectiveCamera(), 900);
  const mesh = roads.group.children[0] as THREE.Mesh;
  const lights = mesh.geometry.getAttribute('lights');
  expect(lights.getX(0)).toBeGreaterThan(0);
  expect(lights.getY(0)).toBeLessThan(0);
});
