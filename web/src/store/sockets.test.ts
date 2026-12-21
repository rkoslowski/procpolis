import { describe, expect, it } from 'vitest';

import { ProcessStore } from './processes';
import {
  formatAddress,
  displaysOf,
  holders,
  isDoor,
  netlinkTopics,
  pipePartners,
  reachOf,
  SocketKind,
  SocketStore,
  trafficOf,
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

  it('knows how fast a process sends and receives', () => {
    const store = new SocketStore();
    const mine = activity(1, { sockets: [1n, 2n, 3n] });
    const tcp = (id: number, sent: number, received: number) =>
      socket(id, { inode: BigInt(id), state: 1, sent, received });
    // The first sight says nothing about speed: the bytes may be hours old.
    store.apply([tcp(1, 1000, 0), tcp(2, 0, 0), tcp(4, 0, 0)], null, 10);
    expect(trafficOf(mine, store, 10)).toMatchObject({ sent: 0, received: 0, sentInAll: 1000 });
    // 1 changed after a long silence: since the last look, 2 seconds ago. 4 isn't ours.
    store.apply([tcp(1, 3000, 400), tcp(4, 9000, 9000)], null, 60);
    expect(trafficOf(mine, store, 60)).toMatchObject({ sent: 1000, received: 200 });
    store.apply([tcp(1, 4000, 400), tcp(2, 500, 0)], null, 61);
    expect(trafficOf(mine, store, 61)).toMatchObject({ sent: 1250, received: 0 });
    // Silent again, and closed.
    expect(trafficOf(mine, store, 70)).toMatchObject({ sent: 0, received: 0, sentInAll: 4500 });
    store.apply([], Uint32Array.of(1, 2), 71);
    expect(trafficOf(mine, store, 71)).toBeNull();
    expect(trafficOf(undefined, store, 71)).toBeNull();
  });

  it('names what a process talks to the kernel about', () => {
    const store = new SocketStore();
    const netlink = (id: number, path: string) =>
      socket(id, { kind: SocketKind.Netlink, inode: BigInt(id), path });
    store.apply([netlink(1, 'route'), netlink(2, 'audit'), netlink(3, 'route')], null);
    expect(netlinkTopics(activity(1, { sockets: [1n, 3n] }), store)).toEqual(['route']);
    expect(netlinkTopics(activity(1), store)).toEqual([]);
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

  it('knows which display a process shows its windows on', () => {
    const processes = new ProcessStore();
    processes.apply([process(1), process(2), process(3)], null, null, [
      activity(1, { sockets: [11n, 21n] }), // XWayland: the server's ends
      activity(2, { sockets: [12n] }), // an X11 program, by the abstract name
      activity(3, { sockets: [22n] }), // a Wayland program
    ]);
    const sockets = new SocketStore();
    sockets.apply(
      [
        socket(1, { kind: SocketKind.Unix, inode: 11n, peer: 12n, path: '@/tmp/.X11-unix/X0' }),
        socket(2, { kind: SocketKind.Unix, inode: 12n, peer: 11n }),
        socket(3, {
          kind: SocketKind.Unix,
          inode: 21n,
          peer: 22n,
          path: '/run/user/1000/wayland-0',
        }),
        socket(4, { kind: SocketKind.Unix, inode: 22n, peer: 21n }),
      ],
      null,
    );
    expect(displaysOf(2, sockets, processes)).toEqual(['X11']);
    expect(displaysOf(3, sockets, processes)).toEqual(['Wayland']);
    expect(displaysOf(1, sockets, processes)).toEqual([]); // it serves, it isn't a client
  });
});
