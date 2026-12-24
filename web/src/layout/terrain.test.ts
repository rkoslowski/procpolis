import { describe, expect, it } from 'vitest';

import { CELL, SHORE } from './center';
import { METER } from './landmark';
import { MOST_SPREAD, Soil, spreadFor, Terrain } from './terrain';

/** Lands of all sizes, from a few files to a million. */
const LANDS = [0, 0.1, 0.4, 0.8, 1.2, MOST_SPREAD].map((spread) => {
  const plots = 2000 + 400_000 * spread;
  return Terrain.for(spread, plots, plots / 2);
});

const rowOf = (land: Terrain, line: (x: number) => number): Soil[] =>
  Array.from({ length: 400 }, (_, i) => {
    const x = (i - 200) * CELL;
    return land.soilAt(x, Math.floor(line(x) / CELL) * CELL, false);
  });

describe('spreadFor', () => {
  it('grows with the city, up to a limit', () => {
    const spreads = [30, 3000, 40_000, 300_000, 3_000_000].map(spreadFor);
    expect(spreads[0]).toBe(0);
    expect(spreads.at(-1)).toBe(MOST_SPREAD);
    expect(spreads).toEqual([...spreads].sort((a, b) => a - b));
  });
});

describe('Terrain', () => {
  it('has room for the plots it was made for, and no more than a tenth beyond that', () => {
    for (const plots of [500, 20_000, 200_000]) {
      const land = Terrain.for(spreadFor(plots), plots, plots);
      for (const isNorth of [true, false]) {
        const { x, z, width, depth } = land.boundsOf(isNorth);
        let count = 0;
        for (let left = x; left < x + width; left += CELL) {
          for (let top = z; top < z + depth; top += CELL) {
            const soil = land.soilAt(left, top, isNorth);
            count += soil === Soil.Land || soil === Soil.Rail ? 1 : 0;
          }
        }
        // The smallest land there is reaches a little around the landmarks, so it can be larger than needed.
        expect(count).toBeGreaterThan(0.9 * plots);
        if (plots > 5000) {
          expect(count).toBeLessThan(1.1 * plots);
        }
      }
    }
  });

  it('keeps the landmarks on their side of the river, off the water', () => {
    for (const land of LANDS) {
      for (const [name, plot] of Object.entries(land.plots)) {
        const middle = plot.z + plot.depth / 2;
        const side = Math.sign(land.fromRiver(plot.x + plot.width / 2, middle));
        for (let x = plot.x; x <= plot.x + plot.width; x += plot.width / 20) {
          for (const z of [plot.z, plot.z + plot.depth]) {
            // The Shipyard lies on the bank, where the river hardly bends.
            const least = name === 'Shipyard' ? -3 : 0;
            expect(side * land.fromRiver(x, z) - SHORE * METER).toBeGreaterThanOrEqual(least);
          }
        }
      }
    }
  });

  it('lets the river through from one side to the other', () => {
    for (const land of LANDS) {
      expect(rowOf(land, (x) => land.riverAt(x) + CELL).every((soil) => soil !== Soil.Land)).toBe(
        true,
      );
      expect(land.fromRiver(700, land.riverAt(700))).toBeCloseTo(0);
    }
  });

  it('has a closed line for the trains around all landmarks, once there is room for it', () => {
    expect(LANDS[0]?.ring).toEqual([]);
    for (const { ring, plots } of LANDS.slice(1)) {
      ring.forEach((point, i) => {
        const next = ring[(i + 1) % ring.length] ?? point;
        const step = Math.hypot(next.x - point.x, next.z - point.z);
        expect(step).toBeGreaterThan(5);
        expect(step).toBeLessThan(11);
        for (const { x, z, width, depth } of Object.values(plots)) {
          const away = Math.hypot(
            Math.max(0, x - point.x, point.x - x - width),
            Math.max(0, z - point.z, point.z - z - depth),
          );
          expect(away).toBeGreaterThan(4);
        }
      });
    }
  });

  it('has bridges that reach over the water and are inside of the city', () => {
    for (const land of LANDS) {
      const bridges = land.bridges();
      expect(bridges.length).toBeGreaterThan(1);
      for (const { x, z, length } of bridges) {
        expect(length).toBeGreaterThan(2 * land.shoreAt(x));
        expect(land.fromCity(x, z)).toBeLessThan(0);
      }
    }
  });

  it('is the same land for the same city', () => {
    const [a, b] = [Terrain.for(1, 90_000, 30_000), Terrain.for(1, 90_000, 30_000)];
    expect([a.north, a.south, a.ring, a.plots]).toEqual([b.north, b.south, b.ring, b.plots]);
  });
});
