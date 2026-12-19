import { describe, expect, it } from 'vitest';

import { ProcessStore } from './processes';
import {
  formatAddress,
  holders,
  isDoor,
  pipePartners,
  reachOf,
  SocketKind,
  SocketStore,
} from './sockets';
import { activity, process, socket } from './testing';

describe('sockets', () => {
  it('writes addresses as everyone does', () => {
    expect(formatAddress(Uint8Array.of(192, 0, 2, 7), 443)).toBe('192.0.2.7:443');
    expect(formatAddress(new Uint8Array(16), 22)).toBe('[::]:22');
    const v6 = new Uint8Array(16);
    v6.set([0x20, 0x01, 0x0d, 0xb8]);
    v6[15] = 1;
    expect(formatAddress(v6, 80)).toBe('[2001:db8::1]:80');
    const loopback = new Uint8Array(16);
    loopback[15] = 1;
    expect(formatAddress(loopback, 631)).toBe('[::1]:631');
  });

  it('tells doors from connections, and how far a door reaches', () => {
    expect(isDoor(socket(1, { state: 10 }))).toBe(true);
    expect(isDoor(socket(1, { kind: SocketKind.Udp, state: 7 }))).toBe(true);
    expect(isDoor(socket(1, { state: 1 }))).toBe(false);
    expect(reachOf(socket(1))).toBe('everywhere');
    expect(reachOf(socket(1, { local: Uint8Array.of(127, 0, 0, 53) }))).toBe('here');
    const loopback = new Uint8Array(16);
    loopback[15] = 1;
    expect(reachOf(socket(1, { local: loopback }))).toBe('here');
    expect(reachOf(socket(1, { local: Uint8Array.of(192, 0, 2, 7) }))).toBe('one address');
  });

  it('forgets closed ones', () => {
    const store = new SocketStore();
    store.apply([socket(1), socket(2)], null);
    store.apply([socket(2, { state: 7 })], Uint32Array.of(1));
    expect([...store.byId.keys()]).toEqual([2]);
    expect(store.byId.get(2)?.state).toBe(7);
  });

  it('finds who holds a socket or a pipe', () => {
    const processes = new ProcessStore();
    processes.apply([process(1), process(2)], null, null, [
      activity(1, { sockets: [5n], pipes: [9n] }),
      activity(2, { pipes: [9n] }),
    ]);
    const found = holders(processes);
    expect(found.sockets.get(5n)).toEqual([1]);
    expect(found.pipes.get(9n)).toEqual([1, 2]);
  });

  it('finds who shares pipes with a process, and how many', () => {
    const processes = new ProcessStore();
    processes.apply([process(1), process(2), process(3)], null, null, [
      activity(1, { pipes: [7n, 8n, 9n, 9n] }), // both ends of 9
      activity(2, { pipes: [7n, 8n] }),
      activity(3, { pipes: [6n] }),
    ]);
    expect([...pipePartners(1, processes)]).toEqual([[2, 2]]);
    expect([...pipePartners(3, processes)]).toEqual([]);
    expect([...pipePartners(4, processes)]).toEqual([]);
  });
});
