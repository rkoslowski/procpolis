import { SocketKind } from '../protocol/generated/procpolis/proto/socket-kind.js';
import type { Activity, ProcessStore } from './processes';

// The sockets of the system (ADR 0025), and who holds them and the pipes. Free of DOM and Three.js,
// like the other stores.

export { SocketKind };

export interface Socket {
  readonly id: number;
  /** The same number as in the activities of the processes that hold it. */
  readonly inode: bigint;
  readonly kind: SocketKind;
  /** The kernel's numbers for the states of TCP: see STATES. */
  readonly state: number;
  /** TCP and UDP: 4 or 16 bytes, all zeros for any address. Empty for Unix sockets. */
  readonly local: Uint8Array;
  readonly localPort: number;
  readonly remote: Uint8Array;
  readonly remotePort: number;
  /** Unix sockets: a path, or "@name" for one that only the kernel knows. Untrusted text. */
  readonly path: string;
  /** Unix sockets: the inode of the other end, or 0n. */
  readonly peer: bigint;
  readonly user: number;
  readonly receiveQueue: number;
  readonly sendQueue: number;
  /** TCP: microseconds there and back; packets sent again; bytes that arrived, and received. */
  readonly rtt: number;
  readonly retransmits: number;
  readonly sent: number;
  readonly received: number;
}

export const LISTENING = 10;
const CONNECTED = 1;
/** For UDP: bound, but not to one other end. */
const CLOSED = 7;

/** The kernel's numbers (include/net/tcp_states.h), in words. */
export const STATES: Readonly<Record<number, string>> = {
  1: 'connected',
  2: 'connecting',
  3: 'being accepted',
  4: 'closing',
  5: 'closing',
  6: 'closed, waiting',
  7: 'closed',
  8: 'closing, the other end has',
  9: 'closing, last word',
  10: 'listening',
  11: 'closing, both at once',
};

/** Bytes per second. */
export interface Traffic {
  readonly sent: number;
  readonly received: number;
}

/** How often the sensor looks at the sockets, in seconds. */
const LOOK_SECONDS = 2;

/** All of them, by ID. */
export class SocketStore {
  readonly byId = new Map<number, Socket>();
  /** How fast each TCP connection was when it last changed, and when that was. */
  private readonly speeds = new Map<number, Traffic & { readonly at: number }>();

  clear(): void {
    this.byId.clear();
    this.speeds.clear();
  }

  /** `now` is in seconds, from any starting point. */
  apply(sockets: readonly Socket[], ends: Uint32Array | null, now = 0): void {
    for (const socket of sockets) {
      const before = this.byId.get(socket.id);
      if (before !== undefined && socket.kind === SocketKind.Tcp) {
        // Only sockets that changed are sent. So if it was silent for a while, all of this has
        // come since the last look, and not since it was sent last.
        const since = now - (this.speeds.get(socket.id)?.at ?? -Infinity);
        const seconds = since > 0 && since < 2 * LOOK_SECONDS ? since : LOOK_SECONDS;
        this.speeds.set(socket.id, {
          sent: Math.max(0, socket.sent - before.sent) / seconds,
          received: Math.max(0, socket.received - before.received) / seconds,
          at: now,
        });
      }
      this.byId.set(socket.id, socket);
    }
    for (const id of ends ?? []) {
      this.byId.delete(id);
      this.speeds.delete(id);
    }
  }

  /** The traffic of each TCP socket that isn't silent, by inode. */
  traffic(now: number): Map<bigint, Traffic> {
    const result = new Map<bigint, Traffic>();
    for (const [id, { sent, received, at }] of this.speeds) {
      const socket = this.byId.get(id);
      if (socket !== undefined && now - at < 2 * LOOK_SECONDS && sent + received > 0) {
        result.set(socket.inode, { sent, received });
      }
    }
    return result;
  }
}

/** What a process sends and receives over TCP, summed over its connections. Null without any. */
export function trafficOf(
  activity: Activity | undefined,
  sockets: SocketStore,
  now: number,
): (Traffic & { readonly sentInAll: number; readonly receivedInAll: number }) | null {
  const mine = new Set(activity?.sockets ?? []);
  const speeds = sockets.traffic(now);
  const sum = { sent: 0, received: 0, sentInAll: 0, receivedInAll: 0 };
  let any = false;
  for (const socket of mine.size === 0 ? [] : sockets.byId.values()) {
    if (socket.kind === SocketKind.Tcp && !isDoor(socket) && mine.has(socket.inode)) {
      const speed = speeds.get(socket.inode);
      any = true;
      sum.sent += speed?.sent ?? 0;
      sum.received += speed?.received ?? 0;
      sum.sentInAll += socket.sent;
      sum.receivedInAll += socket.received;
    }
  }
  return any ? sum : null;
}

/** What a process talks to the kernel about over netlink, such as "route". */
export function netlinkTopics(activity: Activity | undefined, sockets: SocketStore): string[] {
  const mine = new Set(activity?.sockets ?? []);
  const topics = new Set<string>();
  for (const { kind, inode, path } of mine.size === 0 ? [] : sockets.byId.values()) {
    if (kind === SocketKind.Netlink && mine.has(inode)) {
      topics.add(path);
    }
  }
  return [...topics].sort();
}

/** Whether a socket waits for others to come: a listening TCP or Unix socket, or UDP that isn't connected. */
export const isDoor = ({ kind, state }: Socket): boolean =>
  state === LISTENING || (kind === SocketKind.Udp && state === CLOSED);

/** How far it can be reached from: everywhere, only from this computer, or one address. */
export type Reach = 'everywhere' | 'here' | 'one address';

const isLoopback = (address: Uint8Array): boolean =>
  address.length === 4
    ? address[0] === 127
    : address.slice(0, 15).every((byte) => byte === 0) && address[15] === 1;

export function reachOf({ local }: Socket): Reach {
  if (local.every((byte) => byte === 0)) {
    return 'everywhere';
  }
  return isLoopback(local) ? 'here' : 'one address';
}

const oneEnd = (local: Uint8Array, port: number, other: Uint8Array, otherPort: number): string =>
  `${formatAddress(local, port)} ${formatAddress(other, otherPort)}`;

/**
 * The connections over TCP and UDP that never leave this computer, by inode, with the inode of their other end; null if
 * that is gone or hidden.
 */
export function stayingHere(sockets: SocketStore): Map<bigint, bigint | null> {
  const connections = [...sockets.byId.values()].filter(
    (socket) =>
      (socket.kind === SocketKind.Tcp || socket.kind === SocketKind.Udp) && !isDoor(socket),
  );
  const byEnds = new Map<string, bigint>();
  for (const { kind, local, localPort, remote, remotePort, inode } of connections) {
    byEnds.set(`${String(kind)} ${oneEnd(local, localPort, remote, remotePort)}`, inode);
  }
  const here = new Map<bigint, bigint | null>();
  for (const { kind, local, localPort, remote, remotePort, inode } of connections) {
    const other = byEnds.get(`${String(kind)} ${oneEnd(remote, remotePort, local, localPort)}`);
    if (other !== undefined || isLoopback(remote)) {
      here.set(inode, other ?? null);
    }
  }
  return here;
}

export const isConnection = ({ state }: Socket): boolean => state === CONNECTED;

/** "192.0.2.7:443" or "[2001:db8::1]:443". */
export function formatAddress(bytes: Uint8Array, port: number): string {
  if (bytes.length === 4) {
    return `${bytes.join('.')}:${String(port)}`;
  }
  const words = Array.from(
    { length: 8 },
    (_, i) => ((bytes[2 * i] ?? 0) << 8) | (bytes[2 * i + 1] ?? 0),
  );
  // The longest run of zeros becomes "::", as everyone writes it.
  let best = { at: -1, length: 1 };
  for (let at = 0; at < 8;) {
    let end = at;
    while (end < 8 && words[end] === 0) {
      end++;
    }
    if (end - at > best.length) {
      best = { at, length: end - at };
    }
    at = end === at ? at + 1 : end;
  }
  const hex = (part: number[]) => part.map((word) => word.toString(16)).join(':');
  const text =
    best.at < 0
      ? hex(words)
      : `${hex(words.slice(0, best.at))}::${hex(words.slice(best.at + best.length))}`;
  return `[${text}]:${String(port)}`;
}

/** Who holds which socket and which pipe: processes by inode. */
export interface Holders {
  readonly sockets: ReadonlyMap<bigint, readonly number[]>;
  readonly pipes: ReadonlyMap<bigint, readonly number[]>;
}

export function holders(processes: ProcessStore): Holders {
  const sockets = new Map<bigint, number[]>();
  const pipes = new Map<bigint, number[]>();
  const add = (map: Map<bigint, number[]>, inode: bigint, id: number) => {
    const list = map.get(inode);
    if (list === undefined) {
      map.set(inode, [id]);
    } else {
      list.push(id);
    }
  };
  for (const id of processes.byId.keys()) {
    const activity = processes.activity(id);
    for (const inode of activity?.sockets ?? []) {
      add(sockets, inode, id);
    }
    for (const inode of activity?.pipes ?? []) {
      add(pipes, inode, id);
    }
  }
  return { sockets, pipes };
}

/** The processes that share at least one pipe with `id`, and how many. */
export function pipePartners(id: number, processes: ProcessStore): Map<number, number> {
  const mine = new Set(processes.activity(id)?.pipes ?? []);
  const partners = new Map<number, number>();
  if (mine.size === 0) {
    return partners;
  }
  for (const [inode, ids] of holders(processes).pipes) {
    if (!mine.has(inode)) {
      continue;
    }
    for (const other of new Set(ids)) {
      if (other !== id) {
        partners.set(other, (partners.get(other) ?? 0) + 1);
      }
    }
  }
  return partners;
}

export type Display = 'Wayland' | 'X11';

const DISPLAYS: readonly [RegExp, Display][] = [
  [/\/wayland-\d+$/, 'Wayland'],
  [/\/\.X11-unix\/X\d+$/, 'X11'], // also "@/tmp/.X11-unix/X0", which XWayland opens too
];

/** How a process shows its windows: the displays whose sockets it holds the client end of. */
export function displaysOf(id: number, sockets: SocketStore, processes: ProcessStore): Display[] {
  const mine = new Set(processes.activity(id)?.sockets ?? []);
  const found = new Set<Display>();
  for (const { kind, state, path, peer } of sockets.byId.values()) {
    // The server's end of an accepted connection carries the path; its peer is the client's end.
    const display = DISPLAYS.find(([pattern]) => pattern.test(path))?.[1];
    if (kind === SocketKind.Unix && state !== 10 && display !== undefined && mine.has(peer)) {
      found.add(display);
    }
  }
  return [...found].sort();
}
