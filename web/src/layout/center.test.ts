import { expect, it } from 'vitest';

import { CENTER, NORTH_EDGE, PLOTS, SHORE, SOUTH_EDGE, isOfSystem } from './center';
import { METER } from './landmark';
import type { Rect } from './treemap';

const overlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.z < b.z + b.depth && b.z < a.z + a.depth;

it('gives every landmark its own plot, between the files and off the river', () => {
  const plots = Object.entries(PLOTS);
  for (const [name, plot] of plots) {
    expect(plots.filter(([other, one]) => other !== name && overlap(one, plot))).toEqual([]);
    expect(plot.z).toBeGreaterThan(NORTH_EDGE * METER);
    expect(plot.z + plot.depth).toBeLessThan(SOUTH_EDGE * METER);
    const river = { x: CENTER.x, width: CENTER.width, z: -SHORE * METER, depth: 2 * SHORE * METER };
    expect(overlap(river, plot)).toBe(false);
  }
});

it('knows which folders belong to the system', () => {
  const system = ['/', '/usr', '/etc', '/var', '/var/tmp', '/run', '/tmp', '/dev/shm', '/boot'];
  const own = ['/home', '/home/me', '/var/home/me/work', '/run/media/me/disk', '/mnt/x', '/usrs'];
  expect(system.filter((path) => !isOfSystem(path))).toEqual([]);
  expect(own.filter(isOfSystem)).toEqual([]);
});
