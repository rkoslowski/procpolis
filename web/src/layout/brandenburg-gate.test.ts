import { describe, expect, it } from 'vitest';

import { placeBrandenburgGate } from './brandenburg-gate';
import { expectSound, factsOf, many, modelsIn, quarterOf, thing } from './landmark-testing';

const GROUND = { x: 1.04, z: -0.86, width: 0.24, depth: 0.3 };
const plan = (sections: Parameters<typeof quarterOf>[0]) =>
  placeBrandenburgGate(quarterOf(sections), GROUND);
const wifi = (signal: number) =>
  factsOf({ 'signal in dBm': signal }).map((fact) => ({ ...fact, group: 'Wi-Fi' }));

describe('placeBrandenburgGate', () => {
  it.each([0, 1, 13, 150])('has a place on its ground for %i of everything', (n) => {
    const sections = {
      Interfaces: [
        thing('main', { summary: 'main gate, idle', height: 1, facts: wifi(-50) }),
        ...many('gates', n, { facts: wifi(-90) }),
      ],
      Neighbors: many('neighbors', n, { summary: 'reachable, a router' }),
      Firewall: many('firewall', Math.min(n, 9), { shade: 'weak' }),
      Doors: many('doors', n, { shade: 'weak' }),
      Connections: many('connections', n, { height: 1 }),
      'Local sockets': many('unix', n, { height: 1 }),
      'Something new': [thing('else')],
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

  it('shows the signal of a radio network in bars', () => {
    const bars = (signal: number) =>
      modelsIn(plan({ Interfaces: [thing('a', { facts: wifi(signal) })] }), 'signalBar').length;
    expect([-40, -60, -70, -90].map(bars)).toEqual([4, 3, 2, 1]);
  });

  it('opens only the doors that anybody can reach', () => {
    const doors = plan({ Doors: [thing('open', { shade: 'weak' }), thing('shut')] });
    expect(modelsIn(doors, 'doorOpen').map(({ place }) => place)).toEqual(['open']);
    expect(modelsIn(doors, 'doorShut').map(({ place }) => place)).toEqual(['shut']);
  });
});
