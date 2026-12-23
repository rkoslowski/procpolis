import { describe, expect, it } from 'vitest';

import { FsStore } from '../store/fs-store';
import { ProcessStore } from '../store/processes';
import { SocketKind, SocketStore } from '../store/sockets';
import { activity, columns, dir, file, process, socket } from '../store/testing';
import { roadsFrom, type Road, type Start } from './roads';

const HERE = Uint8Array.of(127, 0, 0, 1);
const FAR = Uint8Array.of(192, 0, 2, 7);

/**
 * Program 2 runs as process 10, program 3 as 11 and 12; 4 is a library that 10 and 11 have loaded. 10 has a pipe with
 * 11 and 12, two Unix sockets with 11, a TCP connection to 11 on this computer, and one to somewhere else.
 */
function city() {
  const files = new FsStore();
  files.applyCreates(columns([dir(1, 0), file(2, 1), file(3, 1), file(4, 1)]));
  const processes = new ProcessStore();
  processes.apply(
    [
      process(10, { program: 2, libraries: [4, 99] }), // 99 isn't in the city
      process(11, { program: 3, libraries: [4] }),
      process(12, { program: 3 }),
    ],
    null,
    null,
    [
      activity(10, { pipes: [70n], sockets: [1n, 3n, 5n, 7n] }),
      activity(11, { pipes: [70n, 71n], sockets: [2n, 4n, 6n] }),
      activity(12, { pipes: [70n, 71n] }),
    ],
  );
  const sockets = new SocketStore();
  const unix = (id: number, peer: number) =>
    socket(id, { inode: BigInt(id), kind: SocketKind.Unix, peer: BigInt(peer) });
  const tcp = (id: number, ports: [number, number], remote: Uint8Array, sent = 0) =>
    socket(id, {
      inode: BigInt(id),
      kind: SocketKind.Tcp,
      state: 1,
      local: HERE,
      localPort: ports[0],
      remote,
      remotePort: ports[1],
      sent,
    });
  sockets.apply(
    [
      unix(1, 2),
      unix(2, 1),
      unix(3, 4),
      unix(4, 3),
      tcp(5, [80, 90], HERE),
      tcp(6, [90, 80], HERE),
      tcp(7, [81, 443], FAR),
    ],
    null,
    1,
  );
  sockets.apply([tcp(7, [81, 443], FAR, 4000)], null, 3);
  const row = (id: number) => files.indexOf(id) ?? -1;
  const from = (start: Partial<Start>) =>
    roadsFrom({ home: row(2), people: [], file: null, ...start }, processes, files, sockets, 3);
  return { row, from };
}

const counts = (roads: readonly Road[]) =>
  Object.fromEntries(roads.map(({ kind, to, count }) => [`${kind} ${String(to)}`, count]));

describe('roadsFrom', () => {
  it('leads from a process to everything it is connected with, once per connection', () => {
    const { row, from } = city();
    expect(counts(from({ people: [10] }))).toEqual({
      [`library ${String(row(4))}`]: 1,
      [`pipe ${String(row(3))}`]: 1, // one pipe, though two processes there hold it
      [`socket ${String(row(3))}`]: 3, // two Unix sockets, and TCP that never leaves this computer
      'network connections/7': 1,
    });
  });

  it('knows how much goes over the network, and nothing about the rest', () => {
    const roads = city().from({ people: [10] });
    expect(roads.find(({ kind }) => kind === 'network')?.sent).toBeGreaterThan(0);
    for (const { sent, received } of roads.filter(({ kind }) => kind !== 'network')) {
      expect(sent + received).toBe(0);
    }
  });

  it('has no roads inside one building', () => {
    const { row, from } = city();
    // The pipe 71 only connects the two that live here.
    expect(counts(from({ home: row(3), people: [11, 12], file: 3 }))).toEqual({
      [`library ${String(row(4))}`]: 1,
      [`pipe ${String(row(2))}`]: 1,
      [`socket ${String(row(2))}`]: 3,
    });
  });

  it('leads from a library to those who use it, and from a connection to who has it', () => {
    const { row, from } = city();
    expect(counts(from({ home: row(4), file: 4 }))).toEqual({
      [`library ${String(row(2))}`]: 1,
      [`library ${String(row(3))}`]: 1,
    });
    expect(counts(from({ home: 'connections/7', people: [10] }))).toEqual({
      [`network ${String(row(2))}`]: 1,
    });
  });

  it('has none for what nobody uses', () => {
    expect(city().from({ file: 2 })).toEqual([]);
  });

  it('has none for a processor, where programs only pass through', () => {
    expect(city().from({ home: 'cpu/cpu3', people: [10] })).toEqual([]);
  });
});
