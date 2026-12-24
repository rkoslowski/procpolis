import { describe, expect, it } from 'vitest';

import { FactStore } from '../store/facts';
import { ProcessStore } from '../store/processes';
import { SocketKind, SocketStore } from '../store/sockets';
import { activity, facts, process, socket } from '../store/testing';
import { channelSections, vanOf } from './channels';
import { Desk, type Building } from './quarter';

const only = (buildings: readonly Building[] | undefined, name: string): Building => {
  const found = buildings?.find((building) => building.name === name);
  if (found === undefined) {
    throw new Error(`no building ${name}`);
  }
  return found;
};

describe('channels in the City gates', () => {
  const processes = new ProcessStore();
  processes.apply(
    [process(1, { name: 'sshd' }), process(2, { name: 'shell' }), process(3, { name: 'cat' })],
    null,
    null,
    [
      activity(1, { sockets: [10n, 11n, 20n, 22n] }),
      activity(2, { sockets: [21n], pipes: [30n, 31n] }),
      activity(3, { pipes: [30n] }),
    ],
  );
  const sockets = new SocketStore();
  sockets.apply(
    [
      socket(10, { state: 10, localPort: 22 }),
      socket(11, {
        local: Uint8Array.of(127, 0, 0, 1),
        localPort: 40000,
        remote: Uint8Array.of(127, 0, 0, 1),
        remotePort: 631,
        sent: 4096,
      }),
      socket(20, { kind: SocketKind.Unix, state: 10, path: '/run/user/1000/wayland-0' }),
      socket(21, { kind: SocketKind.Unix, peer: 22n }),
      socket(22, { kind: SocketKind.Unix, peer: 21n, path: '/run/user/1000/wayland-0' }),
    ],
    null,
  );
  const store = new FactStore();
  store.apply([
    facts('units', {
      'sshd.socket': { state: 'active', 'listens on': 'Stream [::]:22', starts: 'sshd.service' },
      'sshd.service': { state: 'inactive' },
      'wayland.socket': { 'listens on': 'Stream /run/user/1000/wayland-0' },
    }),
  ]);
  const desk = new Desk(store);
  const sections = new Map(
    channelSections({ sockets, processes }, desk).map((section) => [
      section.name,
      section.buildings,
    ]),
  );

  /** What a van or a gap in the wall stands for. */
  const insideOf = (buildings: readonly Building[] | undefined, name: string) =>
    only(buildings, name).inside;

  it('has a gap in the wall for each program that others can reach', () => {
    const gap = only(sections.get('Firewall'), 'sshd');
    expect(gap.summary).toBe('can be reached from outside, in 1 way');
    expect([gap.shade, gap.people]).toEqual(['weak', [1]]);
    const door = only(gap.inside, 'TCP 0.0.0.0:22');
    expect(door.summary).toBe('sshd, open to every network');
    expect(sections.get('Doors')).toEqual([]);
  });

  it('has one gap for IPv4 and IPv6 together', () => {
    const both = new SocketStore();
    both.apply(
      [
        socket(10, { state: 10, localPort: 22 }),
        socket(11, { state: 10, localPort: 22, local: new Uint8Array(16) }),
      ],
      null,
    );
    const gaps = channelSections({ sockets: both, processes }).find(
      ({ name }) => name === 'Firewall',
    )?.buildings;
    expect(gaps?.map(({ name, inside }) => [name, inside?.length])).toEqual([['sshd', 2]]);
  });

  it('says which socket systemd made, and takes its facts', () => {
    const door = only(insideOf(sections.get('Firewall'), 'sshd'), 'TCP 0.0.0.0:22');
    expect(door.about).toContain('starts sshd.service when the first program connects');
    expect(door.facts.some(({ item }) => item === 'sshd.socket')).toBe(true);
    const display = only(sections.get('Local sockets'), '/run/user/1000/wayland-0');
    expect(display.about).toContain('systemd made it for wayland.socket');
    expect(desk.take('units', 'sshd.socket')).toEqual([]);
  });

  it('judges a door open to every network by the firewall', () => {
    const judge = (lets: string) => {
      const known = new FactStore();
      known.apply([facts('firewall', { public: { target: 'default', 'lets in': lets } })]);
      const all = channelSections({ sockets, processes }, new Desk(known));
      const of = (name: string) => all.find((section) => section.name === name)?.buildings;
      return { gaps: of('Firewall'), doors: of('Doors') };
    };
    const open = only(insideOf(judge('22/tcp').gaps, 'sshd'), 'TCP 0.0.0.0:22');
    expect(open.summary).toBe('sshd, open to every network, and the firewall lets others in');
    expect(open.facts.find(({ key }) => key === 'firewall')?.value).toBe(
      'lets others in (zone public)',
    );
    const { gaps, doors } = judge('22/udp, 443/tcp');
    expect(gaps).toEqual([]);
    const closed = only(doors, 'TCP 0.0.0.0:22');
    expect(closed.shade).toBe('info');
    expect(closed.summary).toBe('sshd, open to every network, but the firewall keeps others out');
  });

  it('keeps connections apart that never leave this computer', () => {
    expect(sections.get('Connections')).toEqual([]);
    const inside = only(sections.get('Connections inside'), '127.0.0.1:40000 → 127.0.0.1:631');
    expect(inside.people).toEqual([1]);
    expect(inside.facts.find(({ key }) => key === 'sent')?.value).toBe(4096);
  });

  it('has a van per program, which drives only while data flows', () => {
    const travelling = new SocketStore();
    const far = (id: number, sent: number) =>
      socket(id, { remote: Uint8Array.of(192, 0, 2, 7), remotePort: 443, localPort: id, sent });
    travelling.apply([far(10, 0), far(20, 0), far(99, 0)], null, 1);
    travelling.apply([far(10, 1e6)], null, 3);
    const vans = (now: number) =>
      channelSections({ sockets: travelling, processes, now }).find(
        ({ name }) => name === 'Connections',
      )?.buildings;
    expect(vans(3)?.map(({ name }) => name)).toEqual(['sshd', 'unknown']);
    const van = only(vans(3), 'sshd');
    expect(van.id).toBe(vanOf(processes.byId.get(1)));
    expect(van.inside).toHaveLength(2);
    expect(van.pace).toBeGreaterThan(0);
    expect(van.summary).toBe('2 connections, in 0 B/s, out 488.3 KiB/s');
    expect(only(vans(60), 'sshd').pace).toBe(0);
    expect(only(vans(60), 'sshd').summary).toBe('2 connections');
  });

  it('lists the clients of the display', () => {
    const display = only(sections.get('Local sockets'), '/run/user/1000/wayland-0');
    expect(display.people).toEqual([2]); // the shell holds the client's end
    expect(display.summary).toBe('sshd, 1 connected');
    expect(display.about).toContain('Wayland');
  });

  it('leaves pipes to the inspector of their processes', () => {
    expect([...sections.keys()]).toEqual([
      'Connections',
      'Firewall',
      'Doors',
      'Local sockets',
      'Connections inside',
    ]);
  });
});
