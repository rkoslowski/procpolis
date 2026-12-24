import { describe, expect, it } from 'vitest';

import { bridgesOn, CENTER, isOfSystem, PLOTS, SHORE, spreadPlots } from './center';
import { METER } from './landmark';
import type { Rect } from './treemap';

const overlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.z < b.z + b.depth && b.z < a.z + a.depth;

describe('the plots of the landmarks', () => {
  it('never touch each other, however far apart they are', () => {
    for (let spread = 0; spread <= 1.5; spread += 0.05) {
      const plots = Object.entries(spreadPlots(spread, () => 0));
      for (const [name, plot] of plots) {
        expect(plots.filter(([other, one]) => other !== name && overlap(one, plot))).toEqual([]);
      }
    }
  });

  it('lie side by side on both banks in a small city', () => {
    const river = { ...CENTER, z: -SHORE * METER, depth: 2 * SHORE * METER };
    for (const plot of Object.values(PLOTS)) {
      expect(overlap(river, plot)).toBe(false);
      expect(plot.x).toBeGreaterThanOrEqual(CENTER.x);
      expect(plot.x + plot.width).toBeLessThanOrEqual(CENTER.x + CENTER.width);
    }
  });
});

it('puts a bridge in the middle of each crossing', () => {
  const [bridge] = bridgesOn([{ x: 40, z: -12, length: 50, turn: 0.2 }]);
  expect(bridge?.box.x).toBeCloseTo(40 - (bridge?.box.width ?? 0) / 2);
  expect(bridge?.box).toMatchObject({ z: -37, depth: 50 });
  expect(bridge?.turn).toBe(0.2);
});

it('knows which folders belong to the system', () => {
  const system = ['/', '/usr', '/etc', '/var', '/var/tmp', '/run', '/tmp', '/dev/shm', '/boot'];
  const own = ['/home', '/home/me', '/var/home/me/work', '/run/media/me/disk', '/mnt/x', '/usrs'];
  expect(system.filter((path) => !isOfSystem(path))).toEqual([]);
  expect(own.filter(isOfSystem)).toEqual([]);
});
