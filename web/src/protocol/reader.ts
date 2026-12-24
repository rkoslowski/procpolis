import { ByteBuffer, SIZE_PREFIX_LENGTH } from 'flatbuffers';

import type { AclEntry as AclEntryTable } from './generated/procpolis/proto/acl-entry.js';
import { Body } from './generated/procpolis/proto/body.js';
import type { ErrorCode } from './generated/procpolis/proto/error-code.js';
import { Error as ErrorTable } from './generated/procpolis/proto/error.js';
import { FsCoverage } from './generated/procpolis/proto/fs-coverage.js';
import type { FsCreates } from './generated/procpolis/proto/fs-creates.js';
import { Frame } from './generated/procpolis/proto/frame.js';
import { Hello } from './generated/procpolis/proto/hello.js';
import { Message } from './generated/procpolis/proto/message.js';
import type { ProcessStats } from './generated/procpolis/proto/process-stats.js';
import type { Pulses as PulsesTable } from './generated/procpolis/proto/pulses.js';
import type { Rights as RightsTable } from './generated/procpolis/proto/rights.js';
import type { Capabilities } from '../store/capabilities';
import type { Program } from '../store/content';
import { isAclTag, type Acl, type AclEntry } from '../store/xattrs';
import type { FactGroup } from '../store/facts';
import type { Mount } from '../store/mounts';
import type { Activity, Process, UsagePass } from '../store/processes';
import type { FileAccess } from '../store/accesses';
import type { Denial } from '../store/denials';
import { SignalCause, type Signal } from '../store/signals';
import type { Socket } from '../store/sockets';
import type { ProcessExit, ProgramStart, Pulses } from '../store/programs';
import { NAMESPACES, type Rights } from '../store/rights';

/** Must match kProtocolVersion in collector/proto/include/procpolis/proto/messages.hpp. */
export const PROTOCOL_VERSION = 1;

const IDENTIFIER = 'PPOL';
const HEADER_BYTES = 12; // size prefix + root offset + identifier
/** Far above any real message. Must match kMaxServerMessageBytes in messages.hpp. */
export const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;
/** The kernel's own default limit is 100,000 mounts (fs.mount-max). */
const MAX_MOUNTS = 100_000;
/** PATH_MAX: the kernel reports no longer paths. The collector cuts off command lines there too. */
const MAX_TEXT_BYTES = 4096;
/** In one message, far above any real number. A hostile count would keep the reader busy. */
const MAX_FACTS = 100_000;
/** The kernel has no more than 2^22 PIDs, and no desktop comes near this. */
const MAX_PROCESSES = 100_000;
/** The sensor sends less: 1,024 names with 16 bytes, and 256 pieces of memory. */
const MAX_THREAD_NAMES_BYTES = 65_536;
const MAX_MEMORY = 1024;
/** There are 13 kinds of open files so far. */
const MAX_OPEN_KINDS = 64;

/** Far above any real number of sockets; a desktop has a few thousand. */
const MAX_SOCKETS = 1_000_000;
/** Input devices and eBPF programs of one process. The collector looks at 4096 open files. */
const MAX_HELD = 4096;
/** sun_path has 108 bytes. */
const MAX_SOCKET_PATH = 108;

/** Must match kMaxLabels in collector/proto/include/procpolis/proto/label.hpp. */
const MAX_LABELS = 65_535;

/** The server sends at most 1,000 per frame. */
const MAX_PULSES = 10_000;

/** One batch of new or changed filesystem entities, as parallel columns (struct of arrays). */
export interface FsColumns {
  readonly ids: Uint32Array;
  readonly parents: Uint32Array;
  readonly kinds: Uint8Array;
  readonly sizes: Float64Array;
  readonly modes: Uint32Array;
  /** n + 1 entries: name i is names[nameOffsets[i] .. nameOffsets[i + 1]]. */
  readonly nameOffsets: Uint32Array;
  /** Raw name bytes. Linux names are bytes, not necessarily UTF-8. */
  readonly names: Uint8Array;
  readonly uids: Uint32Array;
  readonly gids: Uint32Array;
  /** Number of hard links. */
  readonly links: Uint32Array;
  /** Seconds since the Unix epoch. */
  readonly mtimes: Float64Array;
  /** Bytes allocated on disk. */
  readonly allocated: Float64Array;
  readonly inodes: Float64Array;
  /** FsAttrs bits. */
  readonly attrs: Uint16Array;
  /** Like nameOffsets, for where symlinks point. */
  readonly targetOffsets: Uint32Array;
  /** Raw bytes. */
  readonly targets: Uint8Array;
  /** By entity ID. Only for the few that have any. */
  readonly capabilities: ReadonlyMap<number, Capabilities>;
  /** SELinux label of entity i: 0 for none, otherwise labelNames[labels[i] - 1]. */
  readonly labels: Uint16Array;
  /** The labels of this message, decoded. */
  readonly labelNames: readonly string[];
  /** By entity ID. Only for the few that have any. */
  readonly acls: ReadonlyMap<number, Acl>;
  /** Names of the other extended attributes, by entity ID. Decoded like names. */
  readonly xattrs: ReadonlyMap<number, readonly string[]>;
  /** What files that can be run are, by entity ID. Only for those that were looked at. */
  readonly programs: ReadonlyMap<number, Program>;
}

/** How much of the filesystem is followed live. */
export interface Coverage {
  /** The first scan is still running. */
  readonly scanning: boolean;
  /** Directories that can't be followed. */
  readonly unwatched: number;
}

export type ServerMessage =
  | { readonly kind: 'hello'; readonly protocolVersion: number; readonly schemaHash: bigint }
  | { readonly kind: 'error'; readonly code: ErrorCode; readonly text: string }
  | {
      readonly kind: 'frame';
      readonly tick: bigint;
      readonly flags: number;
      readonly fsCreates: FsColumns | null;
      /** IDs of entities that are gone. */
      readonly fsDeletes: Uint32Array | null;
      /** Null if it hasn't changed. */
      readonly coverage: Coverage | null;
      /** The complete mount table. Null if it hasn't changed. */
      readonly mounts: readonly Mount[] | null;
      /** Groups that are new or different. Each one is complete. */
      readonly facts: readonly FactGroup[];
      /** New or changed. */
      readonly processes: readonly Process[];
      /** IDs of processes that have ended. */
      readonly processEnds: Uint32Array | null;
      /** Null if nobody looked. */
      readonly usage: UsagePass | null;
      /** What was read anew about some processes. */
      readonly activities: readonly Activity[];
      /** What happened since the last frame. Null if nothing did. */
      readonly pulses: Pulses | null;
      /** New or changed. */
      readonly sockets: readonly Socket[];
      /** IDs of sockets that are closed. */
      readonly socketEnds: Uint32Array | null;
    };

export function hasIdentifier(bytes: Uint8Array): boolean {
  for (let i = 0; i < IDENTIFIER.length; i++) {
    if (bytes[SIZE_PREFIX_LENGTH + 4 + i] !== IDENTIFIER.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

/** Whether `offsets` cut `bytes` bytes into `n` pieces: from 0, never decreasing, to the end. */
function areOffsets(offsets: Uint32Array, n: number, bytes: number): boolean {
  if (offsets.length !== n + 1 || offsets[0] !== 0 || offsets[n] !== bytes) {
    return false;
  }
  for (let i = 1; i <= n; i++) {
    if ((offsets[i] ?? 0) < (offsets[i - 1] ?? 0)) {
      return false;
    }
  }
  return true;
}

/**
 * Checks that the columns of a batch fit together: equal lengths, and offsets that cover exactly
 * the bytes they point into. Without this, a bad batch could make the store read names out of range
 * or mix up entities.
 */
function readFsColumns(fs: FsCreates): FsColumns | null {
  const ids = fs.idsArray() ?? new Uint32Array(0);
  const n = ids.length;
  if (
    fs.capabilitiesLength() > n ||
    fs.aclsLength() > n ||
    fs.xattrsLength() > n ||
    fs.programsLength() > n
  ) {
    return null; // checked first, for the same reason as the number of mounts
  }
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const labelNames = readLabelNames(fs, decoder);
  const acls = readAcls(fs);
  if (labelNames === null || acls === null) {
    return null;
  }
  const xattrs = new Map<number, string[]>();
  for (let i = 0; i < fs.xattrsLength(); i++) {
    const attributes = fs.xattrs(i);
    const names = attributes?.namesArray();
    if (attributes !== null && names) {
      // Each name ends with a NUL byte, so the last piece is empty.
      xattrs.set(attributes.id(), decoder.decode(names).split('\0').slice(0, -1));
    }
  }
  const programs = new Map<number, Program>();
  for (let i = 0; i < fs.programsLength(); i++) {
    const program = fs.programs(i);
    if (program !== null) {
      programs.set(program.id(), {
        kind: program.kind(),
        interpreter: decoder.decode(program.interpreterArray() ?? undefined),
        hardening: program.hardening(),
      });
    }
  }
  const capabilities = new Map<number, Capabilities>();
  for (let i = 0; i < fs.capabilitiesLength(); i++) {
    const granted = fs.capabilities(i);
    if (granted !== null) {
      capabilities.set(granted.id(), {
        permitted: granted.permitted(),
        inheritable: granted.inheritable(),
        effective: granted.effective(),
        rootUid: granted.rootUid(),
      });
    }
  }
  // A column that is missing holds zeros: the recording is older than the column.
  const columns: FsColumns = {
    ids,
    parents: fs.parentsArray() ?? new Uint32Array(n),
    kinds: fs.kindsArray() ?? new Uint8Array(n),
    sizes: fs.sizesArray() ?? new Float64Array(n),
    modes: fs.modesArray() ?? new Uint32Array(n),
    nameOffsets: fs.nameOffsetsArray() ?? new Uint32Array(n + 1),
    names: fs.namesArray() ?? new Uint8Array(0),
    uids: fs.uidsArray() ?? new Uint32Array(n),
    gids: fs.gidsArray() ?? new Uint32Array(n),
    links: fs.linksArray() ?? new Uint32Array(n),
    mtimes: fs.mtimesArray() ?? new Float64Array(n),
    allocated: fs.allocatedArray() ?? new Float64Array(n),
    inodes: fs.inodesArray() ?? new Float64Array(n),
    attrs: fs.attrsArray() ?? new Uint16Array(n),
    targetOffsets: fs.targetOffsetsArray() ?? new Uint32Array(n + 1),
    targets: fs.targetsArray() ?? new Uint8Array(0),
    capabilities,
    labels: fs.labelsArray() ?? new Uint16Array(n),
    labelNames,
    acls,
    xattrs,
    programs,
  };
  const perEntity = [
    columns.parents,
    columns.kinds,
    columns.sizes,
    columns.modes,
    columns.uids,
    columns.gids,
    columns.links,
    columns.mtimes,
    columns.allocated,
    columns.inodes,
    columns.attrs,
    columns.labels,
  ];
  const fits =
    perEntity.every((column) => column.length === n) &&
    columns.labels.every((label) => label <= labelNames.length) &&
    areOffsets(columns.nameOffsets, n, columns.names.length) &&
    areOffsets(columns.targetOffsets, n, columns.targets.length);
  return fits ? columns : null;
}

/** The dictionary of labels, or null if its offsets don't cut its bytes into pieces. */
function readLabelNames(fs: FsCreates, decoder: TextDecoder): string[] | null {
  const offsets = fs.labelOffsetsArray();
  const bytes = fs.labelNamesArray() ?? new Uint8Array(0);
  if (offsets === null) {
    return bytes.length === 0 ? [] : null;
  }
  const count = offsets.length - 1;
  if (count < 0 || count > MAX_LABELS || !areOffsets(offsets, count, bytes.length)) {
    return null;
  }
  const names: string[] = [];
  for (let j = 0; j < count; j++) {
    names.push(decoder.decode(bytes.subarray(offsets[j], offsets[j + 1])));
  }
  return names;
}

/** By entity ID, or null if an entry has a tag that no ACL has, or permissions beyond rwx. */
function readAcls(fs: FsCreates): Map<number, Acl> | null {
  const acls = new Map<number, Acl>();
  for (let i = 0; i < fs.aclsLength(); i++) {
    const acl = fs.acls(i);
    if (acl === null) {
      continue;
    }
    const entries = (length: number, get: (j: number) => AclEntryTable | null) => {
      const result: AclEntry[] = [];
      for (let j = 0; j < length; j++) {
        const entry = get(j);
        if (entry === null || !isAclTag(entry.tag()) || entry.permissions() > 7) {
          return null;
        }
        result.push({ tag: entry.tag(), permissions: entry.permissions(), id: entry.id() });
      }
      return result;
    };
    const access = entries(acl.accessLength(), (j) => acl.access(j));
    const defaults = entries(acl.defaultsLength(), (j) => acl.defaults(j));
    if (access === null || defaults === null) {
      return null;
    }
    acls.set(acl.id(), { access, defaults });
  }
  return acls;
}

/** Returns null if the table is malformed, and an empty one if the frame has none. */
function readMounts(frame: Frame): Mount[] | null {
  const count = frame.mountsLength();
  if (count > MAX_MOUNTS) {
    return null; // checked first: a hostile count would keep the loop below busy for minutes
  }
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const mounts: Mount[] = [];
  for (let i = 0; i < count; i++) {
    const mount = frame.mounts(i);
    const texts = [
      mount?.pointArray(),
      mount?.rootArray(),
      mount?.fsTypeArray(),
      mount?.sourceArray(),
      mount?.optionsArray(),
    ].map((bytes) => bytes ?? new Uint8Array(0));
    if (mount == null || texts.some((bytes) => bytes.length > MAX_TEXT_BYTES)) {
      return null;
    }
    const [point = '', root = '', fsType = '', source = '', options = ''] = texts.map((bytes) =>
      decoder.decode(bytes),
    );
    mounts.push({
      id: mount.id(),
      parent: mount.parent(),
      point,
      root,
      fsType,
      source,
      options,
      readOnly: mount.readOnly(),
      total: mount.total(),
      free: mount.free(),
      available: mount.available(),
      fsReadOnly: mount.fsReadOnly(),
    });
  }
  return mounts;
}

/** Returns null if it is malformed. */
function readFacts(frame: Frame): FactGroup[] | null {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const groups: FactGroup[] = [];
  let left = MAX_FACTS;
  for (let i = 0; i < frame.factsLength(); i++) {
    const group = frame.facts(i);
    left -= 1 + (group?.factsLength() ?? 0);
    if (group === null || left < 0) {
      return null;
    }
    const facts = [];
    for (let j = 0; j < group.factsLength(); j++) {
      const fact = group.facts(j);
      if (fact === null || !Number.isFinite(fact.number())) {
        return null;
      }
      const text = fact.textArray();
      facts.push({
        item: decoder.decode(fact.itemArray() ?? undefined),
        key: fact.key() ?? '',
        value: text === null || text.length === 0 ? fact.number() : decoder.decode(text),
        unit: fact.unit(),
        counter: fact.counter(),
      });
    }
    groups.push({ name: group.name() ?? '', readNs: group.readNs(), facts });
  }
  return groups;
}

/** Returns null if it is malformed. Like the collector, it never takes a missing user for root. */
function readRights(rights: RightsTable, decoder: TextDecoder): Rights | null {
  const four = (ids: Uint32Array | null): [number, number, number, number] | null => {
    const [real, effective, saved, files] = ids ?? [];
    return ids?.length !== 4 ||
      real === undefined ||
      effective === undefined ||
      saved === undefined ||
      files === undefined
      ? null
      : [real, effective, saved, files];
  };
  const uids = four(rights.uidsArray());
  const gids = four(rights.gidsArray());
  const label = rights.labelArray();
  const namespaces = [...(rights.namespacesArray() ?? [])];
  const uidMap = [...(rights.uidMapArray() ?? [])];
  const gidMap = [...(rights.gidMapArray() ?? [])];
  if (
    uids === null ||
    gids === null ||
    (label?.length ?? 0) > MAX_TEXT_BYTES ||
    (namespaces.length !== 0 && namespaces.length !== NAMESPACES.length) ||
    uidMap.length % 3 !== 0 ||
    gidMap.length % 3 !== 0
  ) {
    return null;
  }
  return {
    uids,
    gids,
    groups: [...(rights.groupsArray() ?? [])],
    effective: rights.capEffective(),
    permitted: rights.capPermitted(),
    inheritable: rights.capInheritable(),
    bounding: rights.capBounding(),
    ambient: rights.capAmbient(),
    noNewPrivs: rights.noNewPrivs(),
    seccomp: rights.seccomp(),
    seccompFilters: rights.seccompFilters(),
    label: decoder.decode(label ?? undefined),
    namespaces,
    uidMap,
    gidMap,
  };
}

/** Returns null if it is malformed. */
function readProcesses(frame: Frame): Process[] | null {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const processes: Process[] = [];
  if (frame.processesLength() > MAX_PROCESSES) {
    return null;
  }
  for (let i = 0; i < frame.processesLength(); i++) {
    const process = frame.processes(i);
    const texts = [
      process?.nameArray(),
      process?.commandArray(),
      process?.exeArray(),
      process?.cwdArray(),
      process?.rootArray(),
      process?.cgroupArray(),
      process?.processorsArray(),
    ];
    if (
      process === null ||
      !Number.isFinite(process.started()) ||
      texts.some((bytes) => (bytes?.length ?? 0) > MAX_TEXT_BYTES)
    ) {
      return null;
    }
    const table = process.rights();
    const rights = table === null ? null : readRights(table, decoder);
    if (table !== null && rights === null) {
      return null;
    }
    const [name = '', command = '', exe = '', cwd = '', root = '', cgroup = '', processors = ''] =
      texts.map((bytes) => decoder.decode(bytes ?? undefined));
    processes.push({
      id: process.id(),
      parent: process.parent(),
      program: process.program(),
      pid: process.pid(),
      started: process.started(),
      flags: process.flags(),
      name,
      command,
      exe,
      cwd,
      root,
      rights,
      tracer: process.tracer(),
      cgroup,
      group: process.group(),
      session: process.session(),
      terminal: process.terminal(),
      processors,
      policy: process.policy(),
      nice: process.nice(),
      realtimePriority: process.realtimePriority(),
      libraries: [...(process.librariesArray() ?? [])],
      writableCode: process.writableCode(),
    });
  }
  return processes;
}

/** Returns null if it is malformed. */
function readActivities(frame: Frame): Activity[] | null {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const activities: Activity[] = [];
  if (frame.activitiesLength() > MAX_PROCESSES) {
    return null;
  }
  for (let i = 0; i < frame.activitiesLength(); i++) {
    const activity = frame.activities(i);
    const names = activity?.threadNamesArray();
    if (
      activity === null ||
      (names?.length ?? 0) > MAX_THREAD_NAMES_BYTES ||
      activity.memoryLength() > MAX_MEMORY ||
      activity.openLength() > MAX_OPEN_KINDS ||
      activity.socketsLength() > MAX_SOCKETS ||
      activity.pipesLength() > MAX_SOCKETS ||
      activity.inputsLength() > MAX_HELD ||
      activity.camerasLength() > MAX_HELD ||
      activity.microphonesLength() > MAX_HELD ||
      activity.bpfProgramsLength() > MAX_HELD
    ) {
      return null;
    }
    const memory = [];
    for (let j = 0; j < activity.memoryLength(); j++) {
      const piece = activity.memory(j);
      const name = piece?.nameArray();
      if (
        piece === null ||
        (name?.length ?? 0) > MAX_TEXT_BYTES ||
        !Number.isFinite(piece.size())
      ) {
        return null;
      }
      memory.push({
        inode: piece.inode(),
        size: piece.size(),
        name: decoder.decode(name ?? undefined),
      });
    }
    const result: Activity = {
      id: activity.id(),
      readNs: activity.readNs(),
      read: activity.read(),
      written: activity.written(),
      yielded: activity.yielded(),
      preempted: activity.preempted(),
      oomScore: activity.oomScore(),
      processor: activity.processor(),
      open: [...(activity.openArray() ?? [])],
      memory,
      threadNames: decoder.decode(names ?? undefined),
      // flatc makes no typed array of 64-bit numbers.
      sockets: Array.from(
        { length: activity.socketsLength() },
        (_, j) => activity.sockets(j) ?? 0n,
      ),
      pipes: Array.from({ length: activity.pipesLength() }, (_, j) => activity.pipes(j) ?? 0n),
      inputs: [...(activity.inputsArray() ?? [])],
      bpfPrograms: Array.from({ length: activity.bpfProgramsLength() }, (_, j) => {
        const program = activity.bpfPrograms(j);
        return { id: program?.id() ?? 0, kind: program?.kind() ?? 0 };
      }),
      bpfMaps: activity.bpfMaps(),
      virtualMachines: activity.virtualMachines(),
      virtualProcessors: activity.virtualProcessors(),
      gpuTime: activity.gpuTime(),
      gpuMemory: activity.gpuMemory(),
      minorFaults: activity.minorFaults(),
      majorFaults: activity.majorFaults(),
      waited: activity.waited(),
      ownMemory: activity.ownMemory(),
      fileMemory: activity.fileMemory(),
      sharedMemory: activity.sharedMemory(),
      stack: activity.stack(),
      code: activity.code(),
      libraryCode: activity.libraryCode(),
      cameras: [...(activity.camerasArray() ?? [])],
      microphones: [...(activity.microphonesArray() ?? [])],
    };
    const numbers = [
      result.read ?? 0,
      result.written ?? 0,
      result.yielded,
      result.preempted,
      result.gpuTime,
      result.gpuMemory,
      result.minorFaults,
      result.majorFaults,
      result.waited,
      result.ownMemory,
      result.fileMemory,
      result.sharedMemory,
      result.stack,
      result.code,
      result.libraryCode,
    ];
    if (!numbers.every(Number.isFinite)) {
      return null;
    }
    activities.push(result);
  }
  return activities;
}

/** Returns null if it is malformed. */
function readSockets(frame: Frame): Socket[] | null {
  if (frame.socketsLength() > MAX_SOCKETS) {
    return null;
  }
  const decoder = new TextDecoder(); // not fatal: paths are bytes
  const sockets: Socket[] = [];
  for (let i = 0; i < frame.socketsLength(); i++) {
    const socket = frame.sockets(i);
    const local = socket?.localArray() ?? new Uint8Array(0);
    const remote = socket?.remoteArray() ?? new Uint8Array(0);
    const path = socket?.pathArray() ?? null;
    const isAddress = (bytes: Uint8Array) => [0, 4, 16].includes(bytes.length);
    if (
      socket === null ||
      !isAddress(local) ||
      !isAddress(remote) ||
      (path?.length ?? 0) > MAX_SOCKET_PATH
    ) {
      return null;
    }
    sockets.push({
      id: socket.id(),
      inode: socket.inode(),
      kind: socket.kind(),
      state: socket.state(),
      local: local.slice(), // a copy: the message goes away
      localPort: socket.localPort(),
      remote: remote.slice(),
      remotePort: socket.remotePort(),
      path: decoder.decode(path ?? undefined),
      peer: socket.peer(),
      user: socket.user(),
      receiveQueue: socket.receiveQueue(),
      sendQueue: socket.sendQueue(),
      rtt: socket.rtt(),
      retransmits: socket.retransmits(),
      sent: Number(socket.sent()),
      received: Number(socket.received()),
    });
  }
  return sockets;
}

/** Returns null if it is malformed. */
function readPulses(table: PulsesTable): Pulses | null {
  if (
    table.startsLength() > MAX_PULSES ||
    table.exitsLength() > MAX_PULSES ||
    table.denialsLength() > MAX_PULSES ||
    table.signalsLength() > MAX_PULSES ||
    table.accessesLength() > MAX_PULSES
  ) {
    return null;
  }
  const decoder = new TextDecoder(); // not fatal: paths are bytes
  const starts: ProgramStart[] = [];
  for (let i = 0; i < table.startsLength(); i++) {
    const start = table.starts(i);
    const path = start?.pathArray() ?? null;
    if (start === null || (path?.length ?? 0) > MAX_TEXT_BYTES) {
      return null;
    }
    starts.push({
      program: start.program(),
      path: decoder.decode(path ?? undefined),
      parent: start.parent(),
    });
  }
  const exits: ProcessExit[] = [];
  for (let i = 0; i < table.exitsLength(); i++) {
    const exit = table.exits(i);
    const path = exit?.pathArray() ?? null;
    if (exit === null || (path?.length ?? 0) > MAX_TEXT_BYTES || !Number.isFinite(exit.lasted())) {
      return null;
    }
    exits.push({
      program: exit.program(),
      path: decoder.decode(path ?? undefined),
      process: exit.process(),
      status: exit.status(),
      lasted: exit.lasted(),
    });
  }
  const denials: Denial[] = [];
  for (let i = 0; i < table.denialsLength(); i++) {
    const denial = table.denials(i);
    if (denial === null) {
      return null;
    }
    const texts = [
      denial.commandArray(),
      denial.permissionsArray(),
      denial.targetClassArray(),
      denial.sourceArray(),
      denial.targetArray(),
      denial.nameArray(),
    ];
    if (texts.some((text) => (text?.length ?? 0) > MAX_TEXT_BYTES)) {
      return null;
    }
    const [command, permissions, targetClass, source, target, name] = texts.map((text) =>
      decoder.decode(text ?? undefined),
    );
    denials.push({
      process: denial.process(),
      pid: denial.pid(),
      command: command ?? '',
      permissions: permissions ?? '',
      targetClass: targetClass ?? '',
      source: source ?? '',
      target: target ?? '',
      name: name ?? '',
      permissive: denial.permissive(),
      fromProgram: denial.fromProgram(),
    });
  }
  const signals: Signal[] = [];
  for (let i = 0; i < table.signalsLength(); i++) {
    const signal = table.signals(i);
    const command = signal?.commandArray();
    const senderCommand = signal?.senderCommandArray();
    if (
      signal === null ||
      signal.cause() > SignalCause.OutOfMemory ||
      (command?.length ?? 0) > MAX_TEXT_BYTES ||
      (senderCommand?.length ?? 0) > MAX_TEXT_BYTES
    ) {
      return null;
    }
    signals.push({
      process: signal.process(),
      pid: signal.pid(),
      command: decoder.decode(command ?? undefined),
      program: signal.program(),
      number: signal.number(),
      cause: signal.cause(),
      sender: signal.sender(),
      senderPid: signal.senderPid(),
      senderCommand: decoder.decode(senderCommand ?? undefined),
    });
  }
  const accesses: FileAccess[] = [];
  for (let i = 0; i < table.accessesLength(); i++) {
    const access = table.accesses(i);
    if (access === null) {
      return null;
    }
    accesses.push({ file: access.file(), process: access.process(), written: access.written() });
  }
  return {
    starts,
    exits,
    lost: table.lost(),
    denials,
    signals,
    lostSignals: table.lostSignals(),
    accesses,
  };
}

/** Returns null if it is malformed. */
function readUsage(stats: ProcessStats): UsagePass | null {
  const ids = stats.idsArray() ?? new Uint32Array(0);
  const n = ids.length;
  // A column that is missing holds zeros, as for files.
  const user = stats.userArray() ?? new Float64Array(n);
  const system = stats.systemArray() ?? new Float64Array(n);
  const memory = stats.memoryArray() ?? new Float64Array(n);
  const threads = stats.threadsArray() ?? new Uint32Array(n);
  const states = stats.statesArray() ?? new Uint8Array(n);
  const numbers = [user, system, memory];
  if (
    [...numbers, threads, states].some((column) => column.length !== n) ||
    !numbers.every((column) => column.every(Number.isFinite))
  ) {
    return null;
  }
  const entries = Array.from(ids, (id, i) => ({
    id,
    user: user[i] ?? 0,
    system: system[i] ?? 0,
    memory: memory[i] ?? 0,
    threads: threads[i] ?? 0,
    state: String.fromCharCode(states[i] ?? 0),
  }));
  return { readNs: stats.readNs(), entries };
}

function readBody(message: Message): ServerMessage | null {
  switch (message.bodyType()) {
    case Body.Hello: {
      const hello = new Hello();
      if (message.body(hello) === null) {
        return null;
      }
      return {
        kind: 'hello',
        protocolVersion: hello.protocolVersion(),
        schemaHash: hello.schemaHash(),
      };
    }
    case Body.Error: {
      const error = new ErrorTable();
      if (message.body(error) === null) {
        return null;
      }
      const text = error.message();
      return { kind: 'error', code: error.code(), text: typeof text === 'string' ? text : '' };
    }
    case Body.Frame: {
      const frame = new Frame();
      if (message.body(frame) === null) {
        return null;
      }
      const fs = frame.fsCreates();
      const fsCreates = fs === null ? null : readFsColumns(fs);
      if (fs !== null && fsCreates === null) {
        return null;
      }
      const coverage = frame.fsCoverage(new FsCoverage());
      const mounts = readMounts(frame);
      const facts = readFacts(frame);
      const processes = readProcesses(frame);
      const stats = frame.processStats();
      const usage = stats === null ? null : readUsage(stats);
      const activities = readActivities(frame);
      const happened = frame.pulses();
      const pulses = happened === null ? null : readPulses(happened);
      const sockets = readSockets(frame);
      if (
        sockets === null ||
        mounts === null ||
        facts === null ||
        processes === null ||
        activities === null ||
        (stats !== null && usage === null) ||
        (happened !== null && pulses === null)
      ) {
        return null;
      }
      return {
        kind: 'frame',
        tick: frame.tick(),
        flags: frame.flags(),
        fsCreates,
        fsDeletes: frame.fsDeletesArray(),
        coverage: coverage && {
          scanning: coverage.scanning(),
          unwatched: coverage.unwatched(),
        },
        mounts: mounts.length > 0 ? mounts : null,
        facts,
        processes,
        processEnds: frame.processEndsArray(),
        usage,
        activities,
        pulses,
        sockets,
        socketEnds: frame.socketEndsArray(),
      };
    }
    default:
      // Auth (clients only) and message types from a newer server: ignored.
      return null;
  }
}

/**
 * Reads one message from the server, or returns null if it is malformed.
 *
 * The TypeScript FlatBuffers runtime has no Verifier (ADR 0004), so this checks the size prefix
 * and identifier itself, validates every column batch, and catches the RangeError a hostile
 * offset can cause. That matters once the hosted demo plays recordings from untrusted sources.
 */
export function readServerMessage(bytes: Uint8Array): ServerMessage | null {
  if (bytes.byteLength < HEADER_BYTES || bytes.byteLength > MAX_MESSAGE_BYTES) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== bytes.byteLength - SIZE_PREFIX_LENGTH || !hasIdentifier(bytes)) {
    return null;
  }
  try {
    return readBody(Message.getSizePrefixedRootAsMessage(new ByteBuffer(bytes)));
  } catch {
    return null;
  }
}
