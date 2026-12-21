import { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';
import type { ProcessStore } from '../store/processes';
import {
  formatAddress,
  holders,
  isDoor,
  reachOf,
  SocketKind,
  STATES,
  type Reach,
  type Socket,
  type SocketStore,
} from '../store/sockets';
import { zonesLettingIn } from '../store/firewall';
import { describeActivation, UNITS, unitOfPath, unitOfPort } from '../store/units';
import {
  building,
  logarithmic,
  type Building,
  type Desk,
  type GroupedFact,
  type Section,
  type Shade,
} from './quarter';

// Sockets as places of the City gates (ADR 0025); pipes are shown on their processes (ADR 0028). Who holds them comes from the activities
// of the processes, so a socket of a process that the sensor may not look into has no holder. Pure
// TypeScript, no DOM and no Three.js.

export interface Channels {
  readonly sockets: SocketStore;
  readonly processes: ProcessStore;
}

const KIND_NAMES: Readonly<Record<SocketKind, string>> = {
  [SocketKind.Tcp]: 'TCP',
  [SocketKind.Udp]: 'UDP',
  [SocketKind.Unix]: 'Unix',
  [SocketKind.Netlink]: 'Netlink',
};

const fact = (
  item: string,
  key: string,
  value: number | string,
  unit = FactUnit.None,
): GroupedFact => ({
  group: 'sockets',
  item,
  key,
  value,
  unit,
  counter: false,
});

/** Names of processes, the first few of them. */
function namesOf(processes: ProcessStore, ids: readonly number[]): string {
  const names = [...new Set(ids.map((id) => processes.byId.get(id)?.name ?? '?'))];
  return names.length > 3
    ? `${names.slice(0, 3).join(', ')} and ${String(names.length - 3)} more`
    : names.join(', ');
}

const REACH: Readonly<Record<ReturnType<typeof reachOf>, readonly [Shade, string]>> = {
  everywhere: ['weak', 'open to every network'],
  here: ['good', 'only from this computer'],
  'one address': ['info', 'on one address'],
};

/**
 * How far a door reaches: open to every network is red only if the firewall lets others in, or
 * if no firewall is known.
 */
function judged(
  reach: Reach,
  zones: string[] | null,
): { shade: Shade; reach: string; firewall: string } {
  const [shade, text] = REACH[reach];
  if (reach !== 'everywhere' || zones === null) {
    return {
      shade,
      reach: text,
      firewall: reach === 'everywhere' ? 'not known: firewalld doesn’t run' : '',
    };
  }
  return zones.length === 0
    ? {
        shade: 'info',
        reach: `${text}, but the firewall keeps others out`,
        firewall: 'keeps others out',
      }
    : {
        shade: 'weak',
        reach: `${text}, and the firewall lets others in`,
        firewall: `lets others in (zone ${zones.join(', zone ')})`,
      };
}

function inetFacts(item: string, socket: Socket, held: string): GroupedFact[] {
  const facts = [
    fact(item, 'kind', KIND_NAMES[socket.kind]),
    fact(item, 'state', STATES[socket.state] ?? String(socket.state)),
    fact(item, 'local', formatAddress(socket.local, socket.localPort)),
    fact(item, 'held by', held === '' ? 'nobody we may see' : held),
    fact(item, 'user', socket.user),
  ];
  if (socket.remotePort !== 0) {
    facts.push(fact(item, 'remote', formatAddress(socket.remote, socket.remotePort)));
  }
  if (socket.kind === SocketKind.Tcp && socket.state !== 10) {
    facts.push(
      fact(item, 'round trip', socket.rtt / 1000, FactUnit.None),
      fact(item, 'sent', socket.sent, FactUnit.Bytes),
      fact(item, 'received', socket.received, FactUnit.Bytes),
      fact(item, 'sent again', socket.retransmits),
    );
  }
  facts.push(
    fact(
      item,
      socket.state === 10 ? 'waiting to be accepted' : 'waiting to be read',
      socket.receiveQueue,
    ),
    fact(item, socket.state === 10 ? 'may wait' : 'waiting to be sent', socket.sendQueue),
  );
  return facts;
}

function aboutPath(path: string): string {
  if (/\/wayland-\d+$/.test(path)) {
    return 'The display: every program with a window talks to it here (Wayland). The people are its clients.';
  }
  if (/\/\.X11-unix\/X\d+$/.test(path)) {
    return 'The display for programs that only know X11 (XWayland). X11 keeps no program apart from another: each can read what is typed into the others. The people are its clients.';
  }
  if (/(^|\/)bus$/.test(path) || path.includes('dbus')) {
    return 'A message bus (D-Bus): programs send each other messages through it. The people are those connected.';
  }
  return 'A Unix socket that waits for programs of this computer. The people are those connected.';
}

/** The sections, from what is open to the network to what never leaves one program. */
export function channelSections({ sockets, processes }: Channels, desk?: Desk): Section[] {
  // A socket that systemd made for a unit (socket activation, ADR 0030) tells so, with its facts.
  const made = (unit: string | null): { about: string; facts: GroupedFact[] } =>
    unit === null || desk === undefined
      ? { about: '', facts: [] }
      : { about: ` ${describeActivation(desk.store, unit)}`, facts: desk.take(UNITS, unit) };
  const held = holders(processes);
  const holdersOf = (inode: bigint) => held.sockets.get(inode) ?? [];
  const all = [...sockets.byId.values()];
  const byInode = new Map(all.map((socket) => [socket.inode, socket]));

  const doors: Building[] = [];
  const connections: Building[] = [];
  const listeners = new Map<string, { socket: Socket; clients: Set<number>; count: number }>();
  const unnamed = { clients: new Set<number>(), count: 0 };
  for (const socket of all) {
    if (socket.kind === SocketKind.Unix) {
      if (socket.state === 10 && socket.path !== '') {
        listeners.set(socket.path, { socket, clients: new Set(), count: 0 });
      }
      continue;
    }
    if (socket.kind === SocketKind.Netlink) {
      continue; // a line in the inspector of its process (ADR 0028)
    }
    const ids = holdersOf(socket.inode);
    const names = namesOf(processes, ids);
    const local = formatAddress(socket.local, socket.localPort);
    if (isDoor(socket)) {
      const item = `${KIND_NAMES[socket.kind]} ${local}`;
      const tcp = socket.kind === SocketKind.Tcp;
      const { shade, reach, firewall } = judged(
        reachOf(socket),
        desk === undefined ? null : zonesLettingIn(desk.store, tcp, socket.localPort),
      );
      const unit = made(desk === undefined ? null : unitOfPort(desk.store, tcp, socket.localPort));
      doors.push(
        building({
          id: `doors/${String(socket.id)}`,
          name: item,
          height: 0.3,
          shade,
          summary: [names, reach].filter((part) => part !== '').join(', '),
          about:
            'A door: a program waits here for others to come. One that is open to every network can be reached by any computer that reaches this one, unless a firewall stops it.' +
            unit.about,
          facts: [
            ...inetFacts(item, socket, names),
            fact(item, 'reach', reach),
            ...(firewall === '' ? [] : [fact(item, 'firewall', firewall)]),
            ...unit.facts,
          ],
          people: ids,
        }),
      );
    } else {
      const item = `${local} → ${formatAddress(socket.remote, socket.remotePort)}`;
      connections.push(
        building({
          id: `connections/${String(socket.id)}`,
          name: item,
          height: 0.05 + 0.95 * logarithmic(socket.sent + socket.received, 1e10),
          shade: socket.state === 1 ? 'info' : 'quiet',
          summary: [names, socket.state === 1 ? '' : (STATES[socket.state] ?? '')]
            .filter((part) => part !== '')
            .join(', '),
          about: `A connection over ${KIND_NAMES[socket.kind]}. The taller, the more it has carried.`,
          facts: inetFacts(item, socket, names),
          people: ids,
        }),
      );
    }
  }
  // An accepted connection carries the name of its listener; its peer belongs to the client.
  for (const socket of all) {
    if (socket.kind !== SocketKind.Unix || socket.state === 10) {
      continue;
    }
    const listener = socket.path === '' ? undefined : listeners.get(socket.path);
    const peer = byInode.get(socket.peer);
    if (listener !== undefined) {
      listener.count++;
      for (const id of peer === undefined ? [] : holdersOf(peer.inode)) {
        listener.clients.add(id);
      }
    } else if (socket.path === '' && (peer === undefined || peer.path === '')) {
      unnamed.count++;
      holdersOf(socket.inode).forEach((id) => unnamed.clients.add(id));
    }
  }
  const local = [...listeners.entries()].map(([path, { socket, clients, count }]) => {
    const servers = namesOf(processes, holdersOf(socket.inode));
    const unit = made(desk === undefined ? null : unitOfPath(desk.store, path));
    return building({
      id: `unix/${path}`,
      name: path,
      height: 0.08 + 0.92 * logarithmic(count, 1000),
      shade: count === 0 ? 'quiet' : 'info',
      summary: [servers, `${String(count)} connected`].filter((part) => part !== '').join(', '),
      about: aboutPath(path) + unit.about,
      facts: [
        fact(path, 'held by', servers === '' ? 'nobody we may see' : servers),
        fact(path, 'connections', count),
        fact(path, 'user', socket.user),
        ...unit.facts,
      ],
      people: [...clients],
    });
  });
  if (unnamed.count > 0) {
    local.push(
      building({
        id: 'unix/unnamed',
        name: 'Without a name',
        height: 0.08 + 0.92 * logarithmic(unnamed.count, 1000),
        shade: 'plain',
        summary: `${String(unnamed.count)} ends`,
        about:
          'Unix sockets that were made in pairs, for two programs or two parts of one program that know each other.',
        facts: [fact('Without a name', 'ends', unnamed.count)],
        people: [...unnamed.clients],
      }),
    );
  }

  return [
    { name: 'Doors', buildings: doors },
    { name: 'Connections', buildings: connections },
    { name: 'Local sockets', buildings: local },
  ];
}
