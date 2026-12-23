import { expect, it } from 'vitest';

import { hitBox, type Box, type Ray } from './treemap';
import { clearView } from './viewpoint';

const AT = { x: 0, y: 0.5, z: 0 };
const SOUTH = { x: 0, y: 1, z: 1 };
const blockedBy =
  (...houses: Box[]) =>
  (ray: Ray, distance: number) =>
    houses.some((house) => hitBox(house, ray) < distance);

it('stays where the camera is if nothing is in the way', () => {
  const { x, y, z } = clearView(AT, SOUTH, 12, blockedBy());
  expect(x).toBeCloseTo(0);
  expect(z).toBeGreaterThan(y);
  expect(Math.hypot(x, y, z)).toBeCloseTo(1);
});

it('looks along the street if a tower stands across', () => {
  const tower = { x: -4, z: 1.5, width: 8, depth: 8, base: 0, height: 60 };
  const direction = clearView(AT, SOUTH, 12, blockedBy(tower));
  expect(blockedBy(tower)({ origin: AT, direction }, 12)).toBe(false);
  expect(Math.abs(direction.x)).toBeGreaterThan(0.3);
});

it('looks from above between walls', () => {
  expect(clearView(AT, SOUTH, 12, () => true).y).toBe(1);
});
