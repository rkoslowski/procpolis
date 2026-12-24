import { describe, expect, it } from 'vitest';

import { planQuarters } from '../layout/civic';
import { placeQuarters } from '../layout/civic-layout';
import { BLOCKS, type Crowd } from '../layout/people';
import { FactStore, type FactGroup } from '../store/facts';
import { ProcessStore } from '../store/processes';
import { facts, process } from '../store/testing';
import { careFor, planNetwork, rideFrom } from './network';

const quartersOf = (groups: FactGroup[], crowd?: Crowd, processes?: ProcessStore) => {
  const store = new FactStore();
  store.apply(groups);
  return planQuarters(store, crowd, processes);
};
const care = (name: string, ...args: Parameters<typeof quartersOf>): string | null => {
  const quarter = quartersOf(...args).find((one) => one.name === name);
  if (quarter === undefined) {
    throw new Error(`no ${name}`);
  }
  return careFor(quarter);
};

const SOME = [
  facts('memory', { '': { MemTotal: 100, MemAvailable: 60 } }),
  facts('modules', { some: { size: 4096 } }),
  facts('load', { '': { '1 minute': 2 } }),
  facts('power', { BAT0: { charge: 80, status: 'Discharging' } }),
  facts('block devices', { sda: { kind: 'disk', size: 1000 } }),
];

describe('the network of the landmarks', () => {
  const network = planNetwork(placeQuarters(quartersOf(SOME)), () => 0);

  it('has a line on each bank, from west to east', () => {
    expect(network.north.map(({ name }) => name)).toEqual(['Power station', 'Reichstag']);
    expect(network.south.map(({ name }) => name)).toEqual(['Gasometer', 'Storage']);
  });

  it('leads from a station to its neighbors, and ends at the last one', () => {
    const [first, last] = network.north;
    expect(rideFrom(network, first?.id ?? '')).toEqual({
      line: 'north',
      at: first,
      west: null,
      east: last,
    });
    expect(rideFrom(network, last?.id ?? '')).toMatchObject({ west: first, east: null });
    expect(rideFrom(network, 'quarter/Atlantis')).toBeNull();
  });

  it('is calm while nothing is wrong', () => {
    expect([...network.north, ...network.south].filter(({ needsCare }) => needsCare)).toEqual([]);
  });
});

describe('what needs attention', () => {
  it('names failed services before crashes', () => {
    const crash = facts('crashes', { '/usr/bin/a': { times: 2, signal: 'SIGSEGV' } });
    const units = (state: string) => facts('units', { 'a.service': { state } });
    expect(care('Town hall', [units('active')])).toBeNull();
    expect(care('Town hall', [units('active'), crash])).toBe('1 program crashed');
    expect(care('Town hall', [units('failed'), crash])).toBe('1 service failed');
  });

  it('names an empty battery, and firmware updates', () => {
    const battery = (charge: number) => [
      facts('power', { BAT0: { charge, status: 'Discharging' } }),
      facts('load', { '': { '1 minute': 2 } }),
    ];
    expect(care('Power station', battery(80))).toBeNull();
    expect(care('Power station', battery(7))).toBe('Battery 7%, discharging');
    const updates = { dock: { version: '1', update: '2' }, disk: { version: '3', update: '4' } };
    expect(care('Workshop', [facts('firmware updates', updates)])).toBe('2 firmware updates');
  });

  it('names programs that need a restart, but not those from elsewhere', () => {
    const processes = new ProcessStore();
    processes.apply([process(1), process(2)], null, null, []);
    const at = (block: string): Crowd => new Map([[block, [1, 2]]]);
    expect(care('Tacheles', [], at(BLOCKS.homeless), processes)).toBe('2 programs need a restart');
    expect(care('Tacheles', [], at(BLOCKS.foreign), processes)).toBeNull();
  });
});
