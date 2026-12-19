import { SocketKind } from '../protocol/generated/procpolis/proto/socket-kind.js';
import type { ProcessStore } from './processes';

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

/** All of them, by ID. */
export class SocketStore {
  readonly byId = new Map<number, Socket>();

  clear(): void {
    this.byId.clear();
  }

  apply(sockets: readonly Socket[], ends: Uint32Array | null): void {
    for (const socket of sockets) {
      this.byId.set(socket.id, socket);
    }
    for (const id of ends ?? []) {
      this.byId.delete(id);
    }
  }
}

/** Whether a socket waits for others to come: a listening TCP or Unix socket, or UDP that isn't connected. */
export const isDoor = ({ kind, state }: Socket): boolean =>
  state === LISTENING || (kind === SocketKind.Udp && state === CLOSED);

/** How far it can be reached from: everywhere, only from this computer, or one address. */
export type Reach = 'everywhere' | 'here' | 'one address';

export function reachOf({ local }: Socket): Reach {
  if (local.every((byte) => byte === 0)) {
    return 'everywhere';
  }
  const isLoopback =
    local.length === 4
      ? local[0] === 127
      : local.slice(0, 15).every((byte) => byte === 0) && local[15] === 1;
  return isLoopback ? 'here' : 'one address';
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
