import { describe, expect, it } from 'vitest';

import { FactStore } from './facts';
import { facts } from './testing';

const second = (n: number) => BigInt(Math.round(n * 1e9));

describe('FactStore', () => {
  it('replaces a group as a whole', () => {
    const store = new FactStore();
    store.apply([facts('power', { AC: { online: 1 }, BAT0: { status: 'Charging' } })]);
    expect(store.items('power')).toEqual(['AC', 'BAT0']);
    expect(store.number('power', 'AC', 'online')).toBe(1);
    expect(store.text('power', 'BAT0', 'status')).toBe('Charging');
    expect(store.number('power', 'BAT0', 'status')).toBeNull();

    store.apply([facts('power', { BAT0: { status: 'Discharging' } })]);
    expect(store.items('power')).toEqual(['BAT0']);
    expect(store.number('power', 'AC', 'online')).toBeNull();
    expect(store.names).toEqual(['power']);
  });

  it('turns counters into rates, whatever the time between two readings', () => {
    const store = new FactStore();
    store.apply([facts('cpu', { cpu0: { idle: 100 } }, second(10))]);
    expect(store.rate('cpu', 'cpu0', 'idle')).toBeNull(); // nothing to compare with
    store.apply([facts('cpu', { cpu0: { idle: 102 } }, second(12.5))]);
    expect(store.rate('cpu', 'cpu0', 'idle')).toBeCloseTo(0.8);
    store.apply([facts('cpu', { cpu0: { idle: 102 }, cpu1: { idle: 7 } }, second(13.5))]);
    expect(store.rate('cpu', 'cpu0', 'idle')).toBe(0);
    expect(store.rate('cpu', 'cpu1', 'idle')).toBeNull(); // just switched on
    store.apply([facts('cpu', { cpu0: { idle: 1 } }, second(14.5))]);
    expect(store.rate('cpu', 'cpu0', 'idle')).toBe(0); // started again
    store.apply([facts('cpu', { cpu0: { idle: 2 } }, second(14.5))]);
    expect(store.rate('cpu', 'cpu0', 'idle')).toBeNull(); // no time has passed
  });
});
