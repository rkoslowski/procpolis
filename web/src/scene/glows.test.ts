import * as THREE from 'three';
import { expect, it } from 'vitest';

import { Glows } from './glows';

const box = { x: 1, z: 2, width: 3, depth: 4, base: 5, height: 6 };

function make() {
  const glows = new Glows(new THREE.BoxGeometry());
  const { geometry } = glows.group.children[0] as THREE.Mesh<THREE.InstancedBufferGeometry>;
  const red = (slot: number) => geometry.getAttribute('tint').getX(slot);
  const born = (slot: number) => geometry.getAttribute('times').getX(slot);
  return { glows, geometry, red, born };
}

it('has one light per building, and the latest event counts', () => {
  const { glows, geometry, red, born } = make();
  glows.light('1', box, 'changed');
  glows.light('2', box, 'changed');
  glows.animate(1000);
  glows.light('1', box, 'started');
  expect(geometry.instanceCount).toBe(2);
  expect(red(0)).toBeLessThan(red(1));
  expect([born(0), born(1)]).toEqual([1, 0]);
});

it('keeps red for ten seconds, whatever else happens', () => {
  const { glows, red } = make();
  glows.light('1', box, 'failed');
  const failed = red(0);
  glows.animate(9000);
  glows.light('1', box, 'started');
  expect(red(0)).toBe(failed);
  glows.animate(10_500);
  glows.light('1', box, 'started');
  expect(red(0)).toBeLessThan(failed);
});

it('lets the oldest make room when there are too many', () => {
  const { glows, geometry } = make();
  for (let i = 0; i < 5000; i++) {
    glows.light(String(i), box, 'changed');
  }
  const most = geometry.instanceCount;
  expect(most).toBeLessThan(5000);
  glows.light('4999', box, 'failed'); // still there, so no new place
  glows.light('0', box, 'failed'); // gone, so it gets one
  expect(geometry.instanceCount).toBe(most);
});
