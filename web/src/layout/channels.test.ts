import { describe, expect, it } from 'vitest';

import { FactStore } from '../store/facts';
import { ProcessStore } from '../store/processes';
import { SocketKind, SocketStore } from '../store/sockets';
import { activity, facts, process, socket } from '../store/testing';
import { channelSections } from './channels';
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

  it('shows a door open to every network', () => {
    const door = only(sections.get('Doors'), 'TCP 0.0.0.0:22');
    expect(door.shade).toBe('weak');
    expect(door.summary).toBe('sshd, open to every network');
    expect(door.people).toEqual([1]);
  });

  it('says which socket systemd made, and takes its facts', () => {
    const door = only(sections.get('Doors'), 'TCP 0.0.0.0:22');
    expect(door.about).toContain('starts sshd.service when the first program connects');
    expect(door.facts.some(({ item }) => item === 'sshd.socket')).toBe(true);
    const display = only(sections.get('Local sockets'), '/run/user/1000/wayland-0');
    expect(display.about).toContain('systemd made it for wayland.socket');
    expect(desk.take('units', 'sshd.socket')).toEqual([]);
  });

  it('judges a door open to every network by the firewall', () => {
    const judge = (lets: string): Building => {
      const known = new FactStore();
      known.apply([facts('firewall', { public: { target: 'default', 'lets in': lets } })]);
      const doors = channelSections({ sockets, processes }, new Desk(known)).find(
        ({ name }) => name === 'Doors',
      )?.buildings;
      return only(doors, 'TCP 0.0.0.0:22');
    };
    const open = judge('22/tcp');
    expect(open.shade).toBe('weak');
    expect(open.summary).toBe('sshd, open to every network, and the firewall lets others in');
    expect(open.facts.find(({ key }) => key === 'firewall')?.value).toBe(
      'lets others in (zone public)',
    );
    const closed = judge('22/udp, 443/tcp');
    expect(closed.shade).toBe('info');
    expect(closed.summary).toBe('sshd, open to every network, but the firewall keeps others out');
  });

  it('shows connections with what they carried', () => {
    const connection = only(sections.get('Connections'), '127.0.0.1:40000 → 127.0.0.1:631');
    expect(connection.people).toEqual([1]);
    expect(connection.facts.find(({ key }) => key === 'sent')?.value).toBe(4096);
  });

  it('lists the clients of the display', () => {
    const display = only(sections.get('Local sockets'), '/run/user/1000/wayland-0');
    expect(display.people).toEqual([2]); // the shell holds the client's end
    expect(display.summary).toBe('sshd, 1 connected');
    expect(display.about).toContain('Wayland');
  });

  it('leaves pipes to the inspector of their processes', () => {
    expect([...sections.keys()]).toEqual(['Doors', 'Connections', 'Local sockets']);
  });
});
