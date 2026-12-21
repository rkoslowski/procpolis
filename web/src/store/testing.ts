import type { Pulses } from './programs';
import { SignalCause, type Signal } from './signals';
import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';
import { FsAttrs } from '../protocol/generated/procpolis/proto/fs-attrs.js';
import { SeccompMode } from '../protocol/generated/procpolis/proto/seccomp-mode.js';
import type { FsColumns } from '../protocol/reader';
import type { Capabilities } from './capabilities';
import type { Program } from './content';
import type { FactGroup } from './facts';
import type { Mount } from './mounts';
import type { Activity, Process, Usage, UsagePass } from './processes';
import type { Rights } from './rights';
import type { Acl } from './xattrs';
import { SocketKind, type Socket } from './sockets';

// Helpers for tests: entities written as objects, turned into the columns a frame carries.

export interface Item {
  readonly id: number;
  readonly parent: number;
  readonly kind: EntityKind;
  readonly size: number;
  /** Text, or raw bytes for names that aren't UTF-8. */
  readonly name: string | readonly number[];
  readonly mode?: number;
  readonly links?: number;
  readonly allocated?: number;
  readonly attrs?: FsAttrs;
  /** Makes it a symlink. */
  readonly target?: string;
  readonly capabilities?: Capabilities;
  readonly label?: string;
  readonly acl?: Acl;
  readonly xattrs?: readonly string[];
  readonly program?: Program;
}

export const dir = (id: number, parent: number, name: Item['name'] = `d${String(id)}`): Item => ({
  id,
  parent,
  kind: EntityKind.Dir,
  size: 0,
  name,
});

export const file = (
  id: number,
  parent: number,
  size = 1024,
  name: Item['name'] = `f${String(id)}`,
): Item => ({ id, parent, kind: EntityKind.File, size, name });

export const mount = (id: number, parent: number, point: string, fsType = 'x'): Mount => ({
  id,
  parent,
  point,
  root: '/',
  fsType,
  source: '',
  options: 'rw',
  readOnly: false,
  fsReadOnly: false,
  total: 0,
  free: 0,
  available: 0,
});

export function columns(items: readonly Item[]): FsColumns {
  const nameOffsets = [0];
  const names: number[] = [];
  const targetOffsets = [0];
  const targets: number[] = [];
  const capabilities = new Map<number, Capabilities>();
  const labelNames: string[] = [];
  const acls = new Map<number, Acl>();
  const xattrs = new Map<number, readonly string[]>();
  const programs = new Map<number, Program>();
  for (const item of items) {
    if (item.program !== undefined) {
      programs.set(item.id, item.program);
    }
    if (item.label !== undefined && !labelNames.includes(item.label)) {
      labelNames.push(item.label);
    }
    if (item.acl !== undefined) {
      acls.set(item.id, item.acl);
    }
    if (item.xattrs !== undefined) {
      xattrs.set(item.id, item.xattrs);
    }
    const { name } = item;
    names.push(...(typeof name === 'string' ? new TextEncoder().encode(name) : name));
    nameOffsets.push(names.length);
    targets.push(...new TextEncoder().encode(item.target ?? ''));
    targetOffsets.push(targets.length);
    if (item.capabilities !== undefined) {
      capabilities.set(item.id, item.capabilities);
    }
  }
  const defaultMode = (item: Item) =>
    item.kind === EntityKind.Dir ? 0o040755 : item.target === undefined ? 0o100644 : 0o120777;
  return {
    ids: Uint32Array.from(items.map((e) => e.id)),
    parents: Uint32Array.from(items.map((e) => e.parent)),
    kinds: Uint8Array.from(items.map((e) => e.kind)),
    sizes: Float64Array.from(items.map((e) => e.size)),
    modes: Uint32Array.from(items.map((e) => e.mode ?? defaultMode(e))),
    nameOffsets: Uint32Array.from(nameOffsets),
    names: Uint8Array.from(names),
    uids: Uint32Array.from(items.map(() => 1000)),
    gids: Uint32Array.from(items.map(() => 1000)),
    links: Uint32Array.from(items.map((e) => e.links ?? 1)),
    mtimes: Float64Array.from(items.map(() => 1.5)),
    allocated: Float64Array.from(items.map((e) => e.allocated ?? e.size)),
    inodes: Float64Array.from(items.map((e) => e.id)),
    attrs: Uint16Array.from(items.map((e) => e.attrs ?? FsAttrs.MountPoint)),
    targetOffsets: Uint32Array.from(targetOffsets),
    targets: Uint8Array.from(targets),
    capabilities,
    labels: Uint16Array.from(
      items.map((e) => (e.label === undefined ? 0 : labelNames.indexOf(e.label) + 1)),
    ),
    labelNames,
    acls,
    xattrs,
    programs,
  };
}

export const process = (id: number, values: Partial<Process> = {}): Process => ({
  id,
  parent: 0,
  program: 0,
  pid: 1000 + id,
  started: 1,
  flags: 0,
  name: `p${String(id)}`,
  command: '',
  exe: '',
  cwd: '/',
  root: '/',
  rights: null,
  tracer: 0,
  cgroup: '',
  group: 1000 + id,
  session: 1000 + id,
  terminal: 0,
  processors: '',
  policy: 0,
  nice: 0,
  realtimePriority: 0,
  libraries: [],
  writableCode: 0,
  ...values,
});

export const activity = (id: number, values: Partial<Activity> = {}): Activity => ({
  id,
  readNs: 0n,
  read: 0,
  written: 0,
  yielded: 0,
  preempted: 0,
  oomScore: 667,
  processor: 0,
  open: [],
  memory: [],
  threadNames: '',
  sockets: [],
  pipes: [],
  inputs: [],
  bpfPrograms: [],
  bpfMaps: 0,
  virtualMachines: 0,
  virtualProcessors: 0,
  gpuTime: 0,
  gpuMemory: 0,
  minorFaults: 0,
  majorFaults: 0,
  waited: 0,
  ownMemory: 0,
  fileMemory: 0,
  sharedMemory: 0,
  stack: 0,
  code: 0,
  libraryCode: 0,
  cameras: [],
  microphones: [],
  ...values,
});

const EVERYTHING = (1n << 41n) - 1n;

/** Those of an ordinary program that a person started, unless told otherwise. */
export const rights = (values: Partial<Rights> = {}): Rights => ({
  uids: [1000, 1000, 1000, 1000],
  gids: [1000, 1000, 1000, 1000],
  groups: [],
  effective: 0n,
  permitted: 0n,
  inheritable: 0n,
  bounding: EVERYTHING,
  ambient: 0n,
  noNewPrivs: false,
  seccomp: SeccompMode.None,
  seccompFilters: 0,
  label: 'u:r:unconfined_t:s0',
  namespaces: [],
  uidMap: [],
  gidMap: [],
  ...values,
});

/** Those of a service of root. */
export const rootRights = (values: Partial<Rights> = {}): Rights =>
  rights({ uids: [0, 0, 0, 0], effective: EVERYTHING, permitted: EVERYTHING, ...values });

/** A look at the processes after some seconds, written as { id: what it uses }. */
export const pass = (
  seconds: number,
  usage: Readonly<Record<number, Partial<Usage>>>,
): UsagePass => ({
  readNs: BigInt(seconds * 1e9),
  entries: Object.entries(usage).map(([id, values]) => ({
    id: Number(id),
    user: 0,
    system: 0,
    memory: 0,
    threads: 1,
    state: 'S',
    ...values,
  })),
});

/** A group of facts, written as { item: { key: value } }. */
export const facts = (
  name: string,
  items: Readonly<Record<string, Readonly<Record<string, number | string>>>>,
  readNs = 0n,
): FactGroup => ({
  name,
  readNs,
  facts: Object.entries(items).flatMap(([item, values]) =>
    Object.entries(values).map(([key, value]) => ({
      item,
      key,
      value,
      unit: FactUnit.None,
      counter: false,
    })),
  ),
});

export const socket = (id: number, values: Partial<Socket> = {}): Socket => ({
  id,
  inode: BigInt(id),
  kind: SocketKind.Tcp,
  state: 1,
  local: new Uint8Array(4),
  localPort: 0,
  remote: new Uint8Array(4),
  remotePort: 0,
  path: '',
  peer: 0n,
  user: 1000,
  receiveQueue: 0,
  sendQueue: 0,
  rtt: 0,
  retransmits: 0,
  sent: 0,
  received: 0,
  ...values,
});

export const signal = (values: Partial<Signal> = {}): Signal => ({
  process: 1,
  pid: 10,
  command: 'program',
  program: 0,
  number: 15,
  cause: SignalCause.Process,
  sender: 0,
  senderPid: 20,
  senderCommand: 'kill',
  ...values,
});

/** Nothing happened, except for this. */
export const pulses = (values: Partial<Pulses> = {}): Pulses => ({
  starts: [],
  exits: [],
  lost: 0,
  denials: [],
  signals: [],
  lostSignals: 0,
  accesses: [],
  ...values,
});
