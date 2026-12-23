import { expect, it } from 'vitest';

import { expectSound, many, modelsIn, plotOf, quarterOf } from './landmark-testing';
import { placeRailwayWorks } from './railway-works';

const GROUND = plotOf('Workshop');

it('is one hall that stands for all devices', () => {
  const sections = { 'PCI devices': many('pci', 30), 'USB devices': many('usb', 9) };
  const plan = placeRailwayWorks(quarterOf(sections), GROUND);
  expectSound(plan, GROUND, sections);
  expect(modelsIn(plan, 'worksHall')).toHaveLength(1);
  expect(plan.places.map(({ id, also }) => [id, also?.length])).toEqual([['quarter/Test', 1]]);
});
