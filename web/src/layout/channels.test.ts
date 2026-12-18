import { describe, expect, it } from 'vitest';

import { ProcessStore } from '../store/processes';
import { SocketKind, SocketStore } from '../store/sockets';
import { activity, process, socket } from '../store/testing';
import { channelSections } from './channels';
import type { Building } from './quarter';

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
  const sections = new Map(
    channelSections({ sockets, processes }).map((section) => [section.name, section.buildings]),
  );

  it('shows a door open to every network', () => {
    const door = only(sections.get('Doors'), 'TCP 0.0.0.0:22');
    expect(door.shade).toBe('weak');
    expect(door.summary).toBe('sshd, open to every network');
    expect(door.people).toEqual([1]);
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

  it('groups pipes by who shares them', () => {
    const pipes = sections.get('Pipes');
    expect(only(pipes, 'shell, cat').people).toEqual([2, 3]);
    expect(only(pipes, 'Inside one program').summary).toBe('1 pipe');
  });
});
