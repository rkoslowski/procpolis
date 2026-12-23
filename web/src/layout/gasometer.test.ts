import { describe, expect, it } from 'vitest';

import { MODELS, pickPlace, type LandmarkModel } from './civic-layout';
import { placeGasometer, TANK } from './gasometer';
import { METER, PLINTH } from './landmark';
import { building, type Building, type Quarter, type Shade } from './quarter';
import type { Box } from './treemap';
import { plotOf } from './landmark-testing';

const GROUND = plotOf('Gasometer');

const thing = (id: string, level: number | null = null, shade: Shade = 'info'): Building =>
  building({ id, name: id, summary: '', height: 0.5, shade, facts: [], level });
const PARTS = ['Programs', 'Files kept ready', 'Shared memory', 'Kernel', 'Drivers', 'Empty'];
/** Memory with these shares in use, in the order of PARTS. */
const memory = (...shares: number[]): Building[] => [
  thing('memory/all', 0.5, 0.5),
  ...PARTS.map((name, i) => thing(`memory/${name}`, shares[i] ?? 0)),
];
const plan = (sections: Readonly<Record<string, readonly Building[]>>) => {
  const quarter: Quarter = {
    name: 'Gasometer',
    about: '',
    summary: '',
    sections: Object.entries(sections).map(([name, buildings]) => ({ name, buildings })),
  };
  return placeGasometer(quarter, GROUND);
};
const boxOf = (built: ReturnType<typeof plan>, id: string): Box => {
  const place = built.places.find((one) => one.id === id);
  if (place === undefined) {
    throw new Error(`${id} has no place`);
  }
  return place.box;
};
const models = (built: ReturnType<typeof plan>, model: LandmarkModel) =>
  built.pieces.filter((piece) => piece.model === model);

const overlap = (a: Box, b: Box): boolean =>
  a.x + a.width > b.x + 1e-9 &&
  b.x + b.width > a.x + 1e-9 &&
  a.z + a.depth > b.z + 1e-9 &&
  b.z + b.depth > a.z + 1e-9 &&
  a.base + a.height > b.base + 1e-9 &&
  b.base + b.height > a.base + 1e-9;

describe('placeGasometer', () => {
  it.each([
    [1, [0.2, 0.4, 0.05, 0.1, 0.1, 0.15]],
    [2, [1, 1, 1, 1, 1, 1]],
    [9, [0, 0, 0, 0, 0, 0]],
  ])('has a place on its ground for %i swap devices and the rest', (n, shares) => {
    const pumps = ['pgpgin', 'pgpgout', 'pswpin', 'pswpout', 'pgfault', 'oom_kill', 'new'];
    const sections = {
      Memory: [...memory(...shares), thing('memory/Huge pages', 1), thing('memory/New', 0.5)],
      Swap: Array.from({ length: n }, (_, i) =>
        thing(`swap/${i % 2 ? 'zram' : 'sda'}${String(i)}`, 1),
      ),
      Pumps: pumps.map((key) => thing(`paging/${key}`, null, 0.5)),
      'Something new': [thing('else')],
    };
    const { places, pieces } = plan(sections);
    const buildings = places.filter((place) => place.building !== null);
    expect(buildings.map(({ id }) => id).sort()).toEqual(
      Object.values(sections)
        .flat()
        .map(({ id }) => id)
        .sort(),
    );
    const boxes = buildings.flatMap(({ box, also = [] }) => [box, ...also]);
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(GROUND.x - 1e-9);
      expect(box.z).toBeGreaterThanOrEqual(GROUND.z - 1e-9);
      expect(box.x + box.width).toBeLessThanOrEqual(GROUND.x + GROUND.width + 1e-9);
      expect(box.z + box.depth).toBeLessThanOrEqual(GROUND.z + GROUND.depth + 1e-9);
    }
    // Rings lie on each other, everything else stands beside each other. A full tank leaves a sliver for
    // what is empty, inside of the last ring.
    const touching = buildings.flatMap((a, i) =>
      buildings
        .slice(i + 1)
        .filter(({ id, box }) => id !== 'memory/Empty' && overlap(a.box, box))
        .map(({ id }) => `${a.id} ${id}`),
    );
    expect(touching.filter((pair) => !pair.includes('memory/Empty'))).toEqual([]);
    const known = new Set(places.map(({ id }) => id));
    for (const { model, box, place } of pieces) {
      expect(place === null || known.has(place)).toBe(true);
      expect(MODELS).toHaveProperty(model);
      expect(box.width * box.height * box.depth).toBeGreaterThan(0);
    }
  });

  it('stacks the uses of memory, each as high as its share', () => {
    const built = plan({ Memory: memory(0.3, 0.4, 0.05, 0.1, 0.05, 0.1) });
    const whole = (TANK[1] - TANK[0]) * METER;
    const order = ['Kernel', 'Drivers', 'Programs', 'Shared memory', 'Files kept ready', 'Empty'];
    let y = (PLINTH + TANK[0]) * METER;
    [0.1, 0.05, 0.3, 0.05, 0.4, 0.1].forEach((share, i) => {
      const box = boxOf(built, `memory/${order[i] ?? ''}`);
      expect(box.base).toBeCloseTo(y, 6);
      expect(box.height).toBeCloseTo(share * whole, 6);
      y += share * whole;
    });
  });

  it('finds each ring from the front', () => {
    const built = plan({ Memory: memory(0.3, 0.4, 0.05, 0.1, 0.05, 0.1) });
    for (const name of PARTS) {
      const { x, width, base, height } = boxOf(built, `memory/${name}`);
      const origin = { x: x + width / 2, y: base + height / 2, z: 1000 };
      const hit = pickPlace(built, { origin, direction: { x: 0, y: 0, z: -1 } });
      expect(hit?.place.id).toBe(`memory/${name}`);
    }
  });

  it('never fills the tank over its top', () => {
    const built = plan({ Memory: memory(0.6, 0.6, 0.3, 0.3, 0.2, 0) });
    const { base, height } = boxOf(built, 'memory/Files kept ready');
    expect(base + height).toBeLessThanOrEqual((PLINTH + TANK[1] + 1) * METER);
  });

  it('puts the lid on what is needed, below the glass', () => {
    const built = plan({ Memory: memory(0.3, 0.4, 0, 0.1) });
    expect(models(built, 'liftRoof')[0]?.box.base).toBeCloseTo(
      boxOf(built, 'memory/Files kept ready').base,
    );
  });

  it('keeps the shadows when a ring moves by less than half a percent', () => {
    const heightAt = (share: number) =>
      boxOf(plan({ Memory: memory(share) }), 'memory/Programs').height;
    expect(heightAt(0.3001)).toBe(heightAt(0.3));
    expect(heightAt(0.31)).toBeGreaterThan(heightAt(0.3));
  });

  it('fills the yard with blocks as far as memory is in huge pages', () => {
    const blocks = (share: number): number =>
      models(plan({ Memory: [thing('memory/Huge pages', share)] }), 'block').length;
    expect([0, 0.03, 0.5, 1].map(blocks)).toEqual([0, 1, 9, 18]);
  });

  it('keeps compressed swap in a ball and that on a disk in a holder', () => {
    const built = plan({ Swap: [thing('swap//dev/zram0', 0.5, 0.5), thing('swap//dev/sda3', 0)] });
    expect(models(built, 'ball').map(({ place }) => place)).toEqual(['swap//dev/zram0']);
    expect(models(built, 'holder').map(({ place }) => place)).toEqual(['swap//dev/sda3']);
    const bar = models(built, 'ballBar')[0]?.box;
    const [wide, high] = MODELS.ballBar;
    expect((bar?.height ?? 0) / (bar?.width ?? 1)).toBeCloseTo((0.5 * high) / wide);
  });

  it('shows which way the pumps work, and nothing for those that rest', () => {
    const built = plan({
      Pumps: [
        thing('paging/pswpin', null, 0.4),
        thing('paging/pswpout', null, 0.4),
        thing('paging/pgpgin', null, 'quiet'),
      ],
    });
    expect(models(built, 'flow').map(({ place, turn }) => [place, turn])).toEqual([
      ['paging/pswpin', undefined],
      ['paging/pswpout', Math.PI],
    ]);
  });

  it('lights the flare only while the kernel ends programs', () => {
    const flames = (shade: Shade): number =>
      models(plan({ Pumps: [thing('paging/oom_kill', null, shade)] }), 'flame').length;
    expect([flames('quiet'), flames(0.1)]).toEqual([0, 1]);
  });
});
