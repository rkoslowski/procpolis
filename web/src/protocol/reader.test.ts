import { Builder } from 'flatbuffers';
import { describe, expect, it } from 'vitest';

import { AclEntry } from './generated/procpolis/proto/acl-entry.js';
import { AclTag } from './generated/procpolis/proto/acl-tag.js';
import { Body } from './generated/procpolis/proto/body.js';
import { ContentKind } from './generated/procpolis/proto/content-kind.js';
import { ElfHardening } from './generated/procpolis/proto/elf-hardening.js';
import { EntityKind } from './generated/procpolis/proto/entity-kind.js';
import { ErrorCode } from './generated/procpolis/proto/error-code.js';
import { Error as ErrorTable } from './generated/procpolis/proto/error.js';
import { FileAcl } from './generated/procpolis/proto/file-acl.js';
import { FileCapabilities } from './generated/procpolis/proto/file-capabilities.js';
import { FileProgram } from './generated/procpolis/proto/file-program.js';
import { FileXattrs } from './generated/procpolis/proto/file-xattrs.js';
import { Frame } from './generated/procpolis/proto/frame.js';
import { FrameFlags } from './generated/procpolis/proto/frame-flags.js';
import { FsAttrs } from './generated/procpolis/proto/fs-attrs.js';
import { FsCoverage } from './generated/procpolis/proto/fs-coverage.js';
import { FsCreates } from './generated/procpolis/proto/fs-creates.js';
import { Hello } from './generated/procpolis/proto/hello.js';
import { Message } from './generated/procpolis/proto/message.js';
import { Mount } from './generated/procpolis/proto/mount.js';
import { Process } from './generated/procpolis/proto/process.js';
import { Rights } from './generated/procpolis/proto/rights.js';
import { ProcessStats } from './generated/procpolis/proto/process-stats.js';
import { readServerMessage } from './reader';
import { encodeAuth } from './writer';

interface Columns {
  ids: number[];
  parents: number[];
  kinds: EntityKind[];
  sizes: number[];
  modes: number[];
  nameOffsets: number[];
  names: number[];
  uids: number[];
  targetOffsets: number[];
  targets: number[];
  capabilitiesOf: number[];
  labels?: number[];
  labelOffsets?: number[];
  labelNames?: number[];
  /** One ACL for the second entity, with one entry. */
  aclEntry?: [tag: number, permissions: number, id: number];
  xattrNames?: number[];
  interpreter?: number[];
}

function finish(builder: Builder, body: Body, offset: number): Uint8Array {
  Message.finishSizePrefixedMessageBuffer(builder, Message.createMessage(builder, body, offset));
  // A copy at offset 0, like a WebSocket message's own ArrayBuffer.
  return builder.asUint8Array().slice();
}

function aclOf(b: Builder, id: number, [tag, permissions, who]: [number, number, number]) {
  FileAcl.startAccessVector(b, 1);
  // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment -- tests send tags that don't exist
  AclEntry.createAclEntry(b, tag, permissions, who);
  const access = b.endVector();
  return FileAcl.createFileAcl(b, id, access, 0);
}

function frameWith(columns: Columns, flags: number = FrameFlags.Keyframe | FrameFlags.KeyframeEnd) {
  const b = new Builder(256);
  const fs = FsCreates.createFsCreates(
    b,
    FsCreates.createIdsVector(b, columns.ids),
    FsCreates.createParentsVector(b, columns.parents),
    FsCreates.createKindsVector(b, columns.kinds),
    FsCreates.createSizesVector(b, columns.sizes),
    FsCreates.createModesVector(b, columns.modes),
    FsCreates.createNameOffsetsVector(b, columns.nameOffsets),
    FsCreates.createNamesVector(b, columns.names),
    FsCreates.createUidsVector(b, columns.uids),
    FsCreates.createGidsVector(b, [10, 11]),
    FsCreates.createLinksVector(b, [1, 1]),
    FsCreates.createMtimesVector(b, [0.5, 1.5]),
    FsCreates.createAllocatedVector(b, [0, 4096]),
    FsCreates.createInodesVector(b, [100, 101]),
    FsCreates.createAttrsVector(b, [FsAttrs.Unreadable, FsAttrs.MountPoint]),
    FsCreates.createTargetOffsetsVector(b, columns.targetOffsets),
    FsCreates.createTargetsVector(b, columns.targets),
    FsCreates.createCapabilitiesVector(
      b,
      columns.capabilitiesOf.map((id) =>
        FileCapabilities.createFileCapabilities(b, id, 1n << 40n, 2n, true, 1000),
      ),
    ),
    columns.labels ? FsCreates.createLabelsVector(b, columns.labels) : 0,
    columns.labelOffsets ? FsCreates.createLabelOffsetsVector(b, columns.labelOffsets) : 0,
    columns.labelNames ? FsCreates.createLabelNamesVector(b, columns.labelNames) : 0,
    columns.aclEntry ? FsCreates.createAclsVector(b, [aclOf(b, 2, columns.aclEntry)]) : 0,
    columns.xattrNames
      ? FsCreates.createXattrsVector(b, [
          FileXattrs.createFileXattrs(b, 2, FileXattrs.createNamesVector(b, columns.xattrNames)),
        ])
      : 0,
    columns.interpreter
      ? FsCreates.createProgramsVector(b, [
          FileProgram.createFileProgram(
            b,
            2,
            ContentKind.Script,
            FileProgram.createInterpreterVector(b, columns.interpreter),
            ElfHardening.Checked | ElfHardening.Pie,
          ),
        ])
      : 0,
  );
  Frame.startFrame(b);
  Frame.addTick(b, 7n);
  // FrameFlags is a bit-flag enum: combinations such as Keyframe | KeyframeEnd are plain numbers.
  Frame.addFlags(b, flags);
  Frame.addFsCreates(b, fs);
  return finish(b, Body.Frame, Frame.endFrame(b));
}

const bytesOf = (text: string) => [...new TextEncoder().encode(text)];

const twoEntities: Columns = {
  ids: [1, 2],
  parents: [0, 1],
  kinds: [EntityKind.Dir, EntityKind.File],
  sizes: [0, 2 ** 40],
  modes: [0o40755, 0o100644],
  nameOffsets: [0, 4, 9],
  names: bytesOf('demofile1'),
  uids: [0, 1000],
  targetOffsets: [0, 0, 4],
  targets: bytesOf('../x'),
  capabilitiesOf: [2],
};

describe('readServerMessage', () => {
  it('reads Hello', () => {
    const b = new Builder(64);
    const bytes = finish(b, Body.Hello, Hello.createHello(b, 1, 0x0123456789abcdefn));
    expect(readServerMessage(bytes)).toEqual({
      kind: 'hello',
      protocolVersion: 1,
      schemaHash: 0x0123456789abcdefn,
    });
  });

  it('reads Error', () => {
    const b = new Builder(64);
    const text = b.createString('unauthorized');
    const bytes = finish(b, Body.Error, ErrorTable.createError(b, ErrorCode.Unauthorized, text));
    expect(readServerMessage(bytes)).toEqual({
      kind: 'error',
      code: ErrorCode.Unauthorized,
      text: 'unauthorized',
    });
  });

  it('reads a keyframe as columns', () => {
    const message = readServerMessage(frameWith(twoEntities));
    expect(message?.kind).toBe('frame');
    if (message?.kind !== 'frame') {
      return;
    }
    expect(message.tick).toBe(7n);
    expect(message.flags).toBe(FrameFlags.Keyframe | FrameFlags.KeyframeEnd);
    expect([...(message.fsCreates?.ids ?? [])]).toEqual([1, 2]);
    expect(message.fsCreates?.sizes[1]).toBe(2 ** 40);
    expect(message.fsCreates?.uids[1]).toBe(1000);
    expect(message.fsCreates?.mtimes[1]).toBe(1.5);
    expect(message.fsCreates?.attrs[0]).toBe(FsAttrs.Unreadable);
    expect([...(message.fsCreates?.targetOffsets ?? [])]).toEqual([0, 0, 4]);
    expect([...(message.fsCreates?.capabilities ?? [])]).toEqual([
      [2, { permitted: 1n << 40n, inheritable: 2n, effective: true, rootUid: 1000 }],
    ]);
  });

  it('reads labels, ACLs and the names of other attributes', () => {
    const message = readServerMessage(
      frameWith({
        ...twoEntities,
        labels: [0, 1],
        labelOffsets: [0, 5],
        labelNames: bytesOf('bin_t'),
        aclEntry: [AclTag.User, 5, 1000],
        xattrNames: bytesOf('user.a\0user.b\0'),
        interpreter: bytesOf('python3'),
      }),
    );
    if (message?.kind !== 'frame' || message.fsCreates === null) {
      throw new Error('no columns');
    }
    expect([...message.fsCreates.labels]).toEqual([0, 1]);
    expect(message.fsCreates.labelNames).toEqual(['bin_t']);
    expect(message.fsCreates.acls.get(2)).toEqual({
      access: [{ tag: AclTag.User, permissions: 5, id: 1000 }],
      defaults: [],
    });
    expect(message.fsCreates.xattrs.get(2)).toEqual(['user.a', 'user.b']);
    expect(message.fsCreates.programs.get(2)).toEqual({
      kind: ContentKind.Script,
      interpreter: 'python3',
      hardening: ElfHardening.Checked | ElfHardening.Pie,
    });
    // Older recordings have none of it.
    const old = readServerMessage(frameWith(twoEntities));
    expect(old?.kind === 'frame' && [...(old.fsCreates?.labels ?? [])]).toEqual([0, 0]);
  });

  it('rejects labels and ACLs that are none', () => {
    const label = { labelOffsets: [0, 5], labelNames: bytesOf('bin_t') };
    // A malformed batch makes the whole message unusable.
    const rejected = (change: Partial<Columns>) =>
      readServerMessage(frameWith({ ...twoEntities, ...change })) === null;
    expect(rejected({ ...label, labels: [0, 1] })).toBe(false);
    expect(rejected({ ...label, labels: [0, 2] })).toBe(true); // beyond the dictionary
    expect(rejected({ ...label, labels: [1] })).toBe(true); // one short
    expect(rejected({ ...label, labels: [0, 1], labelOffsets: [0, 6] })).toBe(true);
    expect(rejected({ labels: [0, 0], labelOffsets: [] })).toBe(true); // present, but empty
    expect(rejected({ aclEntry: [AclTag.Other, 7, 0] })).toBe(false);
    expect(rejected({ aclEntry: [0, 4, 0] })).toBe(true);
    expect(rejected({ aclEntry: [3, 4, 0] })).toBe(true);
    expect(rejected({ aclEntry: [AclTag.Other, 8, 0] })).toBe(true);
  });

  it('reads deletes and coverage, and reports them as null when absent', () => {
    const b = new Builder(64);
    const deletes = Frame.createFsDeletesVector(b, [7, 9]);
    const coverage = FsCoverage.createFsCoverage(b, true, 3);
    Frame.startFrame(b);
    Frame.addFsDeletes(b, deletes);
    Frame.addFsCoverage(b, coverage);
    const message = readServerMessage(finish(b, Body.Frame, Frame.endFrame(b)));
    expect(message).toMatchObject({
      flags: 0, // omitted, as in every live frame
      fsCreates: null,
      fsDeletes: Uint32Array.of(7, 9),
      coverage: { scanning: true, unwatched: 3 },
    });
    expect(readServerMessage(frameWith(twoEntities))).toMatchObject({
      fsDeletes: null,
      coverage: null,
    });
  });

  it('reads the mount table', () => {
    const b = new Builder(64);
    const text = (value: string) => Mount.createPointVector(b, bytesOf(value));
    const full = Mount.createMount(
      b,
      5,
      1,
      text('/mnt'),
      text('/sub'),
      text('btrfs'),
      text('/dev/sda'),
      text('rw'),
      true,
      1e12,
      2e11,
      1e11,
      true,
    );
    Mount.startMount(b);
    const empty = Mount.endMount(b);
    const table = Frame.createMountsVector(b, [full, empty]);
    Frame.startFrame(b);
    Frame.addMounts(b, table);
    const bytes = finish(b, Body.Frame, Frame.endFrame(b));
    expect(readServerMessage(bytes)).toMatchObject({
      mounts: [
        {
          id: 5,
          parent: 1,
          point: '/mnt',
          root: '/sub',
          fsType: 'btrfs',
          readOnly: true,
          total: 1e12,
          free: 2e11,
          available: 1e11,
          fsReadOnly: true,
        },
        { id: 0, point: '', source: '', readOnly: false, total: 0 },
      ],
    });
    expect(readServerMessage(frameWith(twoEntities))).toMatchObject({ mounts: null });

    // A table that claims to have four billion entries must not keep the page busy.
    for (let at = 12; at + 4 <= bytes.length; at += 4) {
      const copy = bytes.slice();
      new DataView(copy.buffer).setUint32(at, 0xffffffff, true);
      const start = performance.now();
      readServerMessage(copy);
      expect(performance.now() - start).toBeLessThan(500);
    }
  });

  it('reads processes, and rejects those that can’t be right', () => {
    const frame = (started: number, command: number[], user: number[]): Uint8Array => {
      const b = new Builder(256);
      const name = Process.createNameVector(b, bytesOf('sh'));
      const text = Process.createCommandVector(b, command);
      Process.startProcess(b);
      Process.addId(b, 7);
      Process.addParent(b, 3);
      Process.addPid(b, 42);
      Process.addStarted(b, started);
      Process.addName(b, name);
      Process.addCommand(b, text);
      const process = Process.endProcess(b);
      const processes = Frame.createProcessesVector(b, [process]);
      const ids = ProcessStats.createIdsVector(b, [7]);
      const seconds = ProcessStats.createUserVector(b, user);
      ProcessStats.startProcessStats(b);
      ProcessStats.addReadNs(b, 5n);
      ProcessStats.addIds(b, ids);
      ProcessStats.addUser(b, seconds);
      const stats = ProcessStats.endProcessStats(b);
      Frame.startFrame(b);
      Frame.addProcesses(b, processes);
      Frame.addProcessStats(b, stats);
      return finish(b, Body.Frame, Frame.endFrame(b));
    };
    expect(readServerMessage(frame(1.5, bytesOf('a\0b\0'), [2.5]))).toMatchObject({
      processes: [
        { id: 7, parent: 3, pid: 42, started: 1.5, name: 'sh', command: 'a\0b\0', exe: '' },
      ],
      usage: { readNs: 5n, entries: [{ id: 7, user: 2.5, system: 0, threads: 0, state: '\0' }] },
    });
    expect(readServerMessage(frame(NaN, [], [2.5]))).toBeNull();
    expect(readServerMessage(frame(1, Array<number>(5000).fill(65), [2.5]))).toBeNull(); // too long
    expect(readServerMessage(frame(1, [], [2.5, 3]))).toBeNull(); // two values for one process
    expect(readServerMessage(frame(1, [], [Infinity]))).toBeNull();
  });

  it('reads rights, and never takes a missing user for root', () => {
    const frame = (uids: number[] | null, namespaces: number[] = []): Uint8Array => {
      const b = new Builder(256);
      const users = uids === null ? 0 : Rights.createUidsVector(b, uids);
      const groups = Rights.createGidsVector(b, [1, 2, 3, 4]);
      const lives = Rights.createNamespacesVector(b, namespaces);
      Rights.startRights(b);
      Rights.addUids(b, users);
      Rights.addGids(b, groups);
      Rights.addCapEffective(b, 1n << 40n);
      Rights.addNamespaces(b, lives);
      const rights = Rights.endRights(b);
      Process.startProcess(b);
      Process.addId(b, 7);
      Process.addRights(b, rights);
      Process.addTracer(b, 9);
      const processes = Frame.createProcessesVector(b, [Process.endProcess(b)]);
      Frame.startFrame(b);
      Frame.addProcesses(b, processes);
      return finish(b, Body.Frame, Frame.endFrame(b));
    };
    expect(readServerMessage(frame([5, 6, 7, 8]))).toMatchObject({
      processes: [
        { tracer: 9, rights: { uids: [5, 6, 7, 8], gids: [1, 2, 3, 4], effective: 1n << 40n } },
      ],
    });
    expect(readServerMessage(frame(null))).toBeNull();
    expect(readServerMessage(frame([5, 6, 7]))).toBeNull();
    expect(readServerMessage(frame([5, 6, 7, 8], [1, 2]))).toBeNull();
  });

  it('ignores the client-only Auth message', () => {
    expect(readServerMessage(encodeAuth('a'.repeat(64)).slice())).toBeNull();
  });

  it('rejects broken framing', () => {
    const good = frameWith(twoEntities);
    expect(readServerMessage(good.subarray(0, good.length - 1))).toBeNull(); // truncated
    expect(readServerMessage(new Uint8Array([...good, 0]))).toBeNull(); // trailing byte
    expect(readServerMessage(new Uint8Array(4))).toBeNull(); // too small

    const otherId = good.slice();
    otherId[8] = 'X'.charCodeAt(0);
    expect(readServerMessage(otherId)).toBeNull();
  });

  it('rejects column batches that do not fit together', () => {
    const cases: Partial<Columns>[] = [
      { parents: [0] }, // one parent short
      { uids: [0, 1000, 1001] }, // one owner too many
      { nameOffsets: [0, 4] }, // one offset short
      { nameOffsets: [1, 4, 9] }, // does not start at 0
      { nameOffsets: [0, 9, 4] }, // decreasing
      { nameOffsets: [0, 4, 99] }, // past the end of the names
      { nameOffsets: [0, 4, 8] }, // does not cover all name bytes
      { targetOffsets: [0, 4] }, // one offset short
      { targetOffsets: [0, 5, 4] }, // decreasing
      { targetOffsets: [0, 0, 5] }, // past the end of the targets
      { capabilitiesOf: [1, 2, 3] }, // more than there are entities
    ];
    for (const change of cases) {
      expect(readServerMessage(frameWith({ ...twoEntities, ...change }))).toBeNull();
    }
  });

  it('reads columns that are missing as zeros', () => {
    const b = new Builder(64);
    const ids = FsCreates.createIdsVector(b, [4, 5]);
    const offsets = FsCreates.createNameOffsetsVector(b, [0, 1, 2]);
    const names = FsCreates.createNamesVector(b, bytesOf('ab'));
    FsCreates.startFsCreates(b);
    FsCreates.addIds(b, ids);
    FsCreates.addNameOffsets(b, offsets);
    FsCreates.addNames(b, names);
    const fs = FsCreates.endFsCreates(b);
    Frame.startFrame(b);
    Frame.addFsCreates(b, fs);
    expect(readServerMessage(finish(b, Body.Frame, Frame.endFrame(b)))).toMatchObject({
      fsCreates: {
        sizes: Float64Array.of(0, 0),
        attrs: Uint16Array.of(0, 0),
        targetOffsets: Uint32Array.of(0, 0, 0),
      },
    });
  });

  it('never throws on corrupted messages', () => {
    const good = frameWith(twoEntities);
    let seed = 12345;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed;
    };
    for (let round = 0; round < 2000; round++) {
      const bytes = good.slice();
      // Corrupt a few bytes after the header, so the prefix and identifier still pass.
      for (let k = 0; k < 4; k++) {
        const at = 12 + (random() % (bytes.length - 12));
        bytes[at] = random() % 256;
      }
      expect(() => readServerMessage(bytes)).not.toThrow();
    }
  });
});
