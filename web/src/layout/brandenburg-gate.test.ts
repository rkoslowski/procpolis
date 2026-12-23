import { describe, expect, it } from 'vitest';

import { MURALS, placeBrandenburgGate, ROAD } from './brandenburg-gate';
import { expectSound, many, modelsIn, plotOf, quarterOf, thing } from './landmark-testing';
import { METER } from './landmark';

const GROUND = plotOf('City gates');
const plan = (sections: Parameters<typeof quarterOf>[0]) =>
  placeBrandenburgGate(quarterOf(sections), GROUND);
const buildingsOf = ({ places }: ReturnType<typeof plan>) =>
  places.filter(({ building }) => building !== null).map(({ id }) => id);

describe('placeBrandenburgGate', () => {
  it.each([0, 1, 8])('has a place on its ground for %i of everything', (n) => {
    const sections = {
      Interfaces: [thing('main', { summary: 'main gate, idle', height: 1 }), ...many('gates', n)],
      Firewall: [...many('openings', n), thing('firewall/public')],
      Connections: many('vans', 3 * n, { pace: 0.5 }),
      'Local sockets': many('unix', 20 * n),
    };
    expectSound(plan(sections), GROUND, sections);
  });

  it('gives the Brandenburg Gate to the default route, and bridges to the others', () => {
    const all = plan({ Interfaces: [thing('lo'), thing('wlan0', { summary: 'main gate, up' })] });
    expect(modelsIn(all, 'brandenburg').map(({ place }) => place)).toEqual(['wlan0']);
    expect(modelsIn(all, 'bridge').map(({ place }) => place)).toEqual(['lo']);
  });

  it('keeps the gate when there is no way out', () => {
    expect(modelsIn(plan({ Interfaces: [thing('lo')] }), 'brandenburg')[0]?.place).toBeNull();
  });

  it('lights more passages for more traffic, and none without any', () => {
    const lights = (height: number) =>
      modelsIn(plan({ Interfaces: [thing('a', { summary: 'main gate', height })] }), 'passageLight')
        .length;
    expect([0.08, 0.2, 1].map(lights)).toEqual([0, 1, 5]);
  });

  it('has a gap with a red light for each program that can be reached, and is closed otherwise', () => {
    const wall = (n: number) => {
      const all = plan({ Firewall: [...many('openings', n), thing('firewall/public')] });
      return {
        paintings: modelsIn(all, ...MURALS).length,
        gaps: modelsIn(all, 'wallGap').length,
        lights: modelsIn(all, 'gapLight').filter(({ lit, tint }) => lit && tint === 'alarm').length,
      };
    };
    expect(wall(0)).toEqual({ paintings: 20, gaps: 0, lights: 0 });
    expect(wall(3)).toEqual({ paintings: 17, gaps: 3, lights: 3 });
    // With very many of them, a gap stands for several.
    expect(wall(40).gaps).toBeLessThanOrEqual(9);
  });

  it('parks the vans without traffic, and drives the others through the gate and back', () => {
    const all = plan({
      Connections: [thing('vans/a', { pace: 0.6 }), thing('vans/b', { pace: 0 })],
    });
    const [busy, idle] = ['vans/a', 'vans/b'].map((id) =>
      modelsIn(all, 'van').find(({ place }) => place === id),
    );
    expect(idle?.move?.pace).toBe(0);
    expect(busy?.move?.pace).toBeGreaterThan(0);
    const way = (busy?.move?.path ?? []).map(([x, z]) => [
      (busy?.box.x ?? 0) + (busy?.box.width ?? 0) / 2 + x,
      (busy?.box.z ?? 0) + (busy?.box.depth ?? 0) / 2 + z,
    ]);
    const front = GROUND.z + GROUND.depth;
    // It gets in front of the gate, stays on the ground, and never jumps, not even from the end to the start.
    expect(Math.max(...way.map(([, z = 0]) => z))).toBeCloseTo(front + ROAD.front * METER, 0);
    way.forEach(([x = 0, z = 0], i) => {
      const [nextX = 0, nextZ = 0] = way[(i + 1) % way.length] ?? [];
      expect(Math.hypot(nextX - x, nextZ - z)).toBeLessThan(1.6);
      expect(x).toBeGreaterThan(GROUND.x);
      expect(z).toBeGreaterThan(GROUND.z);
    });
  });

  it('leaves the vans where they are when another one comes', () => {
    const boxes = (ids: readonly string[]) =>
      new Map(plan({ Connections: ids.map((id) => thing(id)) }).places.map((p) => [p.id, p.box]));
    const before = boxes(['vans/a', 'vans/b', 'vans/c']);
    const after = boxes(['vans/a', 'vans/b', 'vans/c', 'vans/d']);
    const moved = ['vans/a', 'vans/b', 'vans/c'].filter(
      (id) => before.get(id)?.x !== after.get(id)?.x,
    );
    expect(moved).toEqual([]);
  });

  it('has one market hall for all local sockets, which are details', () => {
    const all = plan({ 'Local sockets': many('unix', 90) });
    expect(modelsIn(all, 'marketHall')).toHaveLength(1);
    expect(buildingsOf(all)).toEqual([]);
    expect(all.places.at(-1)?.also).toHaveLength(1);
  });
});
