import { describe, expect, it } from 'vitest';

import { FactStore } from '../store/facts';
import { facts } from '../store/testing';
import { cityGates } from './city-gates';
import { Desk, type Building } from './quarter';

const section = (store: FactStore, name: string): readonly Building[] =>
  cityGates(new Desk(store)).sections.find((part) => part.name === name)?.buildings ?? [];

const only = (buildings: readonly Building[], name: string): Building => {
  const found = buildings.find((building) => building.name === name);
  if (found === undefined) {
    throw new Error(`no building ${name}`);
  }
  return found;
};

describe('city gates', () => {
  const links = (received: number, readNs: bigint) =>
    facts(
      'interfaces',
      {
        lo: { kind: 'loopback', state: 'unknown', received: received * 10, sent: received * 10 },
        eth0: { kind: 'wired', state: 'up', received, sent: 0, errors: 0 },
        wlan0: { kind: 'Wi-Fi', state: 'down', received: 0, sent: 0 },
      },
      readNs,
    );

  it('makes a gate of every interface, taller with more traffic', () => {
    const store = new FactStore();
    store.apply([links(0, 0n)]);
    store.apply([links(2048, 1_000_000_000n)]);
    const gates = section(store, 'Interfaces');
    expect(only(gates, 'eth0').summary).toBe('in 2.0 KiB/s, out 0 B/s');
    expect(only(gates, 'eth0').shade).toBe('good');
    expect(gates.map(({ label }) => label)).toEqual(['Loopback', 'Cable', 'Wi-Fi']);
    expect(only(gates, 'eth0').height).toBeGreaterThan(only(gates, 'wlan0').height);
    expect(only(gates, 'lo').shade).toBe('good'); // "unknown": the driver doesn't say
    expect(only(gates, 'wlan0').summary).toBe('down');
    expect(only(gates, 'wlan0').shade).toBe('quiet');
    // The way to itself is no traffic of the city.
    expect(cityGates(new Desk(store)).summary).toBe('2.0 KiB/s');
  });

  it('marks a gate whose packets fail', () => {
    const store = new FactStore();
    const failing = (errors: number, readNs: bigint) =>
      facts('interfaces', { eth0: { state: 'up', received: 0, sent: 0, errors } }, readNs);
    store.apply([failing(0, 0n)]);
    store.apply([failing(3, 1_000_000_000n)]);
    expect(only(section(store, 'Interfaces'), 'eth0').shade).toBe('weak');
  });

  it('gives each gate its addresses and routes, and the main gate the rules; neighbors are a click away', () => {
    const store = new FactStore();
    store.apply([
      links(0, 0n),
      facts('addresses', {
        '192.0.2.7/24': { interface: 'eth0', scope: 'global' },
        '127.0.0.1/8': { interface: 'lo', scope: 'host' },
      }),
      facts('routes', {
        'main: default on eth0, metric 100': { interface: 'eth0', gateway: '192.0.2.1' },
        'main: 192.0.2.0/24 on eth0': { interface: 'eth0' },
        'main: unreachable 198.51.100.0/24': { kind: 'unreachable' },
      }),
      facts('routing rules', { 'IPv4, priority 0': { action: 'look up local' } }),
      facts('neighbors', {
        '192.0.2.1': { state: 'reachable', router: 'yes' },
        '192.0.2.9': { state: 'failed' },
      }),
    ]);
    const quarter = cityGates(new Desk(store));
    expect(quarter.sections.map(({ name }) => name)).toEqual([
      'Interfaces',
      'Firewall',
      'Neighbors',
    ]);
    const lines = (gate: string) =>
      only(section(store, 'Interfaces'), gate).facts.flatMap(({ key, value }) =>
        ['address', 'route', 'rule'].includes(key) ? [`${key}: ${String(value)}`] : [],
      );
    expect(lines('eth0')).toEqual([
      'address: 192.0.2.7/24, global',
      'route: main: default on eth0, metric 100, via 192.0.2.1',
      'route: main: 192.0.2.0/24 on eth0',
      'route: main: unreachable 198.51.100.0/24',
      'rule: IPv4, priority 0: look up local',
    ]);
    expect(lines('lo')).toEqual(['address: 127.0.0.1/8, host']);
    expect(only(section(store, 'Interfaces'), 'eth0').summary).toMatch(/^main gate/);
    expect(only(section(store, 'Interfaces'), 'lo').summary).not.toMatch(/main gate/);
    expect(only(section(store, 'Interfaces'), 'eth0').links).toEqual([
      'neighbors/192.0.2.1',
      'neighbors/192.0.2.9',
    ]);
    const neighbors = section(store, 'Neighbors');
    expect(only(neighbors, '192.0.2.1').summary).toBe('reachable, a router');
    expect(only(neighbors, '192.0.2.9').shade).toBe('weak');
  });
});
