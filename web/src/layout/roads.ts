import type { FsStore } from '../store/fs-store';
import type { ProcessStore } from '../store/processes';
import {
  formatAddress,
  holders,
  isDoor,
  SocketKind,
  type Socket,
  type SocketStore,
} from '../store/sockets';
import { homeOf, type Home } from './people';

// The roads from what is selected to everything it is connected with (docs/visual-design.md). Only for the
// selection: those of all processes would cover the city. Pure TypeScript, no DOM and no Three.js.

/** To the network, or to other programs on this computer. */
export const ROAD_KINDS = ['network', 'program'] as const;
export type RoadKind = (typeof ROAD_KINDS)[number];

export interface Road {
  readonly kind: RoadKind;
  /** A row, or the id of a place in a quarter. */
  readonly to: Home;
  /** How many connections share this road. */
  readonly count: number;
  /** How many of them are pipes. */
  readonly pipes: number;
  /** Bytes per second away from the selection and towards it. Only known for TCP, 0 for everything else. */
  readonly sent: number;
  readonly received: number;
}

/** What roads can start from. */
export interface Start {
  /** Where it is. No road leads there. */
  readonly home: Home;
  /** The processes it stands for: one, or all that live there. */
  readonly people: readonly number[];
}

/** Places that stand for a connection, and not for those who have it. */
const ENDS: readonly (readonly [string, RoadKind])[] = [
  ['connections/', 'network'],
  ['doors/', 'network'],
  ['unix/', 'program'],
];

/** Where the network begins: all connections of a program share one road. */
export const NETWORK = 'quarter/City gates';

/** Processes only pass through a processor or a graphics card, so what they are connected with isn't its own. */
const PASSED_THROUGH = ['cpu/', 'gpus/'];

const oneEnd = (local: Uint8Array, port: number, other: Uint8Array, otherPort: number): string =>
  `${formatAddress(local, port)} ${formatAddress(other, otherPort)}`;

export function roadsFrom(
  { home, people }: Start,
  processes: ProcessStore,
  files: FsStore,
  sockets: SocketStore,
  now: number,
): Road[] {
  if (typeof home === 'string' && PASSED_THROUGH.some((group) => home.startsWith(group))) {
    return [];
  }
  const roads = new Map<string, { -readonly [Key in keyof Road]: Road[Key] }>();
  const add = (kind: RoadKind, to: Home, pipes = 0, sent = 0, received = 0): void => {
    if (to === home) {
      return;
    }
    const key = `${kind} ${String(to)}`;
    const road = roads.get(key);
    if (road === undefined) {
      roads.set(key, { kind, to, count: 1, pipes, sent, received });
    } else {
      road.count += 1;
      road.pipes += pipes;
      road.sent += sent;
      road.received += received;
    }
  };
  /** One road per connection, even if a home has several processes that hold it. */
  const addHomes = (kind: RoadKind, ids: Iterable<number>, pipes = 0): void => {
    const homes = new Set<Home>();
    for (const id of ids) {
      const process = processes.byId.get(id);
      if (process !== undefined && !mine.has(id)) {
        homes.add(homeOf(process, files));
      }
    }
    homes.forEach((to) => {
      add(kind, to, pipes);
    });
  };

  const end = typeof home === 'string' ? ENDS.find(([group]) => home.startsWith(group)) : undefined;
  const mine = new Set(end === undefined ? people : []);
  if (end !== undefined) {
    addHomes(end[1], people);
    return [...roads.values()];
  }

  if (mine.size === 0) {
    return [...roads.values()];
  }

  const held = holders(processes);
  const isMine = (ids: readonly number[] | undefined) => ids?.some((id) => mine.has(id)) ?? false;
  for (const ids of held.pipes.values()) {
    if (isMine(ids)) {
      addHomes('program', ids, 1);
    }
  }

  const own: Socket[] = [];
  const byEnds = new Map<string, Socket>();
  for (const socket of sockets.byId.values()) {
    if (isMine(held.sockets.get(socket.inode))) {
      own.push(socket);
    }
    if (socket.kind === SocketKind.Tcp && !isDoor(socket)) {
      byEnds.set(oneEnd(socket.local, socket.localPort, socket.remote, socket.remotePort), socket);
    }
  }
  const speeds = sockets.traffic(now);
  for (const socket of own) {
    const { kind, peer, inode, local, localPort, remote, remotePort } = socket;
    if (kind === SocketKind.Unix) {
      addHomes('program', held.sockets.get(peer) ?? []);
    } else if ((kind === SocketKind.Tcp || kind === SocketKind.Udp) && !isDoor(socket)) {
      const partner = byEnds.get(oneEnd(remote, remotePort, local, localPort));
      if (partner !== undefined) {
        addHomes('program', held.sockets.get(partner.inode) ?? []); // it never leaves this computer
      } else {
        const { sent = 0, received = 0 } = speeds.get(inode) ?? {};
        add('network', NETWORK, 0, sent, received);
      }
    }
  }
  return [...roads.values()];
}
