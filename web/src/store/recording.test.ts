import { expect, it } from 'vitest';

import factsGolden from '../../../tests/fixtures/facts.txt?raw';
import factsRecording from '../../../tests/fixtures/facts.ppr?inline';
import labelsGolden from '../../../tests/fixtures/labels.txt?raw';
import labelsRecording from '../../../tests/fixtures/labels.ppr?inline';
import auditGolden from '../../../tests/fixtures/audit.txt?raw';
import auditRecording from '../../../tests/fixtures/audit.ppr?inline';
import heldGolden from '../../../tests/fixtures/held.txt?raw';
import heldRecording from '../../../tests/fixtures/held.ppr?inline';
import compoundsGolden from '../../../tests/fixtures/compounds.txt?raw';
import compoundsRecording from '../../../tests/fixtures/compounds.ppr?inline';
import programsGolden from '../../../tests/fixtures/programs.txt?raw';
import programsRecording from '../../../tests/fixtures/programs.ppr?inline';
import runningGolden from '../../../tests/fixtures/running.txt?raw';
import runningRecording from '../../../tests/fixtures/running.ppr?inline';
import livesGolden from '../../../tests/fixtures/lives.txt?raw';
import livesRecording from '../../../tests/fixtures/lives.ppr?inline';
import processesGolden from '../../../tests/fixtures/processes.txt?raw';
import processesRecording from '../../../tests/fixtures/processes.ppr?inline';
import networkGolden from '../../../tests/fixtures/network.txt?raw';
import networkRecording from '../../../tests/fixtures/network.ppr?inline';
import stormGolden from '../../../tests/fixtures/storm.txt?raw';
import stormRecording from '../../../tests/fixtures/storm.ppr?inline';
import smallGolden from '../../../tests/fixtures/small.txt?raw';
import smallRecording from '../../../tests/fixtures/small.ppr?inline';
import { FrameFlags } from '../protocol/generated/procpolis/proto/frame-flags.js';
import { readServerMessage, type Coverage, type ServerMessage } from '../protocol/reader';
import { ChangeLog } from './changes';
import { FactStore } from './facts';
import { FsStore } from './fs-store';
import type { Mount } from './mounts';
import { ProcessStore } from './processes';
import { AccessStore } from './accesses';
import { DenialStore } from './denials';
import { SignalStore } from './signals';
import { ProgramStore } from './programs';
import type { AclEntry } from './xattrs';
import { SocketStore } from './sockets';

// The C++ replay and these stores read the same recordings and must end in the same state (ADR 0014).
// The expected text comes from procpolis-inspect --canonical; see tests/unit/golden_test.cpp.

/** Splits a recording into messages. Each one is a copy, like what a WebSocket delivers. */
function messagesOf(bytes: Uint8Array): (ServerMessage | null)[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const messages: (ServerMessage | null)[] = [];
  for (let at = 0; at < bytes.length;) {
    const end = at + 4 + view.getUint32(at, true);
    messages.push(readServerMessage(bytes.slice(at, end)));
    at = end;
  }
  return messages;
}

const toBytes = (escaped: string) =>
  Uint8Array.from(
    [...escaped.matchAll(/\\x(..)|([^])/g)].map(([, hex, char = '']) =>
      hex === undefined ? char.charCodeAt(0) : parseInt(hex, 16),
    ),
  );

const quote = (text: string) =>
  `"${[...new TextEncoder().encode(text)]
    .map((byte) => {
      const char = String.fromCharCode(byte);
      return /[ !#-[\]-~]/.test(char) ? char : `\\x${byte.toString(16).padStart(2, '0')}`;
    })
    .join('')}"`;

/** The store keeps decoded text, so the bytes in the expected state have to be decoded as well. */
const asDecoded = (canonical: string) =>
  canonical.replaceAll(/"([^"]*)"/g, (_, escaped: string) =>
    quote(new TextDecoder().decode(toBytes(escaped))),
  );

const whole = (value: number) => BigInt(value).toString();

function decimal(value: number): string {
  const size = Math.abs(value);
  const nanos = Math.floor((size - Math.floor(size)) * 1e9);
  return `${value < 0 ? '-' : ''}${whole(Math.floor(size))}.${String(nanos).padStart(9, '0')}`;
}

const flag = (value: boolean) => (value ? '1' : '0');

const aclText = (key: string, entries: readonly AclEntry[] = []) =>
  entries.length === 0
    ? ''
    : ` ${key}=` +
      entries.map((e) => `${String(e.tag)}:${String(e.permissions)}:${String(e.id)}`).join(',');

/** The same text as write_canonical() in collector/record/src/snapshot.cpp. */
function canonical(
  store: FsStore,
  coverage: Coverage,
  mounts: readonly Mount[],
  known: FactStore,
  processes: ProcessStore,
  sockets: SocketStore,
): string {
  const lines = [
    `coverage scanning=${flag(coverage.scanning)} unwatched=${String(coverage.unwatched)}`,
  ];
  for (const m of mounts) {
    lines.push(
      `mount ${String(m.id)} parent=${String(m.parent)} ${quote(m.point)} root=${quote(m.root)} ` +
        `type=${quote(m.fsType)} source=${quote(m.source)} options=${quote(m.options)} ` +
        `ro=${flag(m.readOnly)} fs_ro=${flag(m.fsReadOnly)} total=${whole(m.total)} ` +
        `free=${whole(m.free)} available=${whole(m.available)}`,
    );
  }
  for (const name of known.names) {
    const { readNs = 0n, facts = [] } = known.group(name) ?? {};
    lines.push(`facts ${quote(name)} read=${String(readNs)} count=${String(facts.length)}`);
    for (const { item, key, value, unit, counter } of facts) {
      const shown = typeof value === 'number' ? decimal(value) : quote(value);
      lines.push(
        `fact ${quote(name)} ${quote(item)} ${quote(key)} ${shown} ` +
          `unit=${String(unit)} counter=${flag(counter)}`,
      );
    }
  }
  const ids = [...store.ids.subarray(0, store.rowCount)];
  const alive = ids.filter((id, row) => store.indexOf(id) === row).sort((a, b) => a - b);
  for (const id of alive) {
    const row = store.indexOf(id) ?? 0;
    const value = (column: ArrayLike<number>) => column[row] ?? NaN;
    const target = store.targets.get(row);
    const caps = store.capabilities.get(row);
    const xattrs = store.xattrs.get(row);
    const program = store.programs.get(row);
    lines.push(
      `${String(id)} parent=${String(value(store.parents))} kind=${String(value(store.kinds))} ` +
        `mode=${value(store.modes).toString(8)} attrs=${String(value(store.attrs))} ` +
        `uid=${String(value(store.uids))} gid=${String(value(store.gids))} ` +
        `links=${String(value(store.links))} size=${whole(value(store.sizes))} ` +
        `allocated=${whole(value(store.allocated))} mtime=${decimal(value(store.mtimes))} ` +
        `inode=${whole(value(store.inodes))} ${quote(store.names[row] ?? '')}` +
        (target === undefined ? '' : ` -> ${quote(target)}`) +
        (caps === undefined
          ? ''
          : ` caps=${caps.permitted.toString(16)}/${caps.inheritable.toString(16)}/` +
            `${flag(caps.effective)}/${String(caps.rootUid)}`) +
        (store.labelOf(row) === '' ? '' : ` label=${quote(store.labelOf(row))}`) +
        aclText('acl', store.acls.get(row)?.access) +
        aclText('default_acl', store.acls.get(row)?.defaults) +
        (xattrs === undefined ? '' : ` xattrs=${quote(xattrs.map((n) => `${n}\0`).join(''))}`) +
        (program === undefined ? '' : ` content=${String(program.kind)}`) +
        (program === undefined || program.interpreter === ''
          ? ''
          : ` interpreter=${quote(program.interpreter)}`) +
        (program === undefined || program.hardening === 0
          ? ''
          : ` hardening=${String(program.hardening)}`),
    );
  }
  const running = [...processes.byId.values()].sort((a, b) => a.id - b.id);
  for (const p of running) {
    lines.push(
      `process ${String(p.id)} parent=${String(p.parent)} program=${String(p.program)} ` +
        `pid=${String(p.pid)} started=${decimal(p.started)} flags=${String(p.flags)} ` +
        `${quote(p.name)} command=${quote(p.command)} exe=${quote(p.exe)} cwd=${quote(p.cwd)} ` +
        `root=${quote(p.root)}`,
    );
    const { rights: r } = p;
    if (r !== null) {
      const caps = [r.effective, r.permitted, r.inheritable, r.bounding, r.ambient];
      lines.push(
        `rights ${String(p.id)} uids=${r.uids.join(',')} gids=${r.gids.join(',')} ` +
          `groups=${r.groups.join(',')} caps=${caps.map((set) => set.toString(16)).join('/')} ` +
          `nnp=${flag(r.noNewPrivs)} seccomp=${String(r.seccomp)}/${String(r.seccompFilters)} ` +
          `label=${quote(r.label)} namespaces=${r.namespaces.join(',')} ` +
          `uid_map=${r.uidMap.join(',')} gid_map=${r.gidMap.join(',')}`,
      );
    }
    if (p.cgroup !== '') {
      lines.push(`cgroup ${String(p.id)} ${quote(p.cgroup)}`);
    }
    if (p.session !== 0 || p.processors !== '') {
      lines.push(
        `session ${String(p.id)} group=${String(p.group)} session=${String(p.session)} ` +
          `terminal=${String(p.terminal)} processors=${quote(p.processors)}`,
      );
    }
    if (p.policy !== 0 || p.nice !== 0 || p.realtimePriority !== 0) {
      lines.push(
        `schedule ${String(p.id)} policy=${String(p.policy)} nice=${String(p.nice)} ` +
          `realtime=${String(p.realtimePriority)}`,
      );
    }
    if (p.libraries.length > 0 || p.writableCode !== 0) {
      lines.push(
        `code ${String(p.id)} libraries=${p.libraries.join(',')} writable=${String(p.writableCode)}`,
      );
    }
    if (p.tracer !== 0) {
      lines.push(`tracer ${String(p.tracer)} of=${String(p.id)}`);
    }
  }
  if (processes.readNs !== null) {
    lines.push(`usage read=${String(processes.readNs)}`);
    for (const { id } of running) {
      const usage = processes.usage(id);
      if (usage !== undefined) {
        const { user, system, memory, threads, state } = usage;
        lines.push(
          `usage ${String(id)} user=${decimal(user)} system=${decimal(system)} ` +
            `memory=${whole(memory)} threads=${String(threads)} state=${quote(state)}`,
        );
      }
    }
  }
  for (const { id } of running) {
    const a = processes.activity(id);
    if (a !== undefined) {
      const visible = (value: number | null) => (value === null ? '?' : whole(value));
      lines.push(
        `activity ${String(id)} time=${String(a.readNs)} read=${visible(a.read)} ` +
          `written=${visible(a.written)} yielded=${whole(a.yielded)} ` +
          `preempted=${whole(a.preempted)} oom=${String(a.oomScore)} ` +
          `processor=${String(a.processor)} open=${a.open.join(',')} ` +
          `threads=${quote(a.threadNames)}`,
        ...a.memory.map(
          (m) =>
            `memory ${String(m.inode)} of=${String(id)} size=${whole(m.size)} ${quote(m.name)}`,
        ),
      );
      if (a.sockets.length > 0 || a.pipes.length > 0) {
        lines.push(
          `channels ${String(id)} sockets=${a.sockets.join(',')} pipes=${a.pipes.join(',')}`,
        );
      }
      if (a.inputs.length > 0 || a.bpfPrograms.length > 0 || a.bpfMaps > 0) {
        const bpf = a.bpfPrograms.map((p) => `${String(p.id)}:${String(p.kind)}`).join(',');
        lines.push(
          `held ${String(id)} inputs=${a.inputs.join(',')} bpf=${bpf} maps=${String(a.bpfMaps)}`,
        );
      }
      if (a.virtualMachines > 0 || a.virtualProcessors > 0) {
        lines.push(
          `machines ${String(id)} vms=${String(a.virtualMachines)} vcpus=${String(a.virtualProcessors)}`,
        );
      }
      if (a.gpuTime > 0 || a.gpuMemory > 0) {
        lines.push(`gpu ${String(id)} time=${String(a.gpuTime)} memory=${String(a.gpuMemory)}`);
      }
      if (a.minorFaults > 0 || a.waited > 0 || a.ownMemory > 0) {
        lines.push(
          `use ${String(id)} faults=${whole(a.minorFaults)}/${whole(a.majorFaults)} ` +
            `waited=${decimal(a.waited)} own=${whole(a.ownMemory)} files=${whole(a.fileMemory)} ` +
            `shared=${whole(a.sharedMemory)} stack=${whole(a.stack)} code=${whole(a.code)} ` +
            `libraries=${whole(a.libraryCode)}`,
        );
      }
      if (a.cameras.length > 0 || a.microphones.length > 0) {
        lines.push(
          `watching ${String(id)} cameras=${a.cameras.join(',')} microphones=${a.microphones.join(',')}`,
        );
      }
    }
  }
  const hex = (bytes: Uint8Array) =>
    [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  for (const s of [...sockets.byId.values()].sort((a, b) => a.id - b.id)) {
    lines.push(
      `socket ${String(s.id)} inode=${String(s.inode)} kind=${String(s.kind)} ` +
        `state=${String(s.state)} local=${hex(s.local)}:${String(s.localPort)} ` +
        `remote=${hex(s.remote)}:${String(s.remotePort)} path=${quote(s.path)} ` +
        `peer=${String(s.peer)} user=${String(s.user)} ` +
        `queues=${String(s.receiveQueue)}/${String(s.sendQueue)} rtt=${String(s.rtt)} ` +
        `retransmits=${String(s.retransmits)} sent=${String(s.sent)} received=${String(s.received)}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

it.each([
  ['files', smallRecording, smallGolden],
  ['facts', factsRecording, factsGolden],
  ['processes', processesRecording, processesGolden],
  ['rights and activities', livesRecording, livesGolden],
  ['programs that start', stormRecording, stormGolden],
  ['sockets and pipes', networkRecording, networkGolden],
  ['labels, ACLs and other attributes', labelsRecording, labelsGolden],
  ['SELinux denials', auditRecording, auditGolden],
  ['input devices and eBPF programs', heldRecording, heldGolden],
  ['what files are', programsRecording, programsGolden],
  ['compounds and virtual machines', compoundsRecording, compoundsGolden],
  ['processes at work', runningRecording, runningGolden],
])('replays a recording of %s to the same state as C++', async (_, recording, golden) => {
  const bytes = new Uint8Array(await (await fetch(recording)).arrayBuffer());
  const [hello, ...frames] = messagesOf(bytes);
  expect(hello?.kind).toBe('hello');

  const store = new FsStore();
  const log = new ChangeLog(10);
  let coverage: Coverage = { scanning: true, unwatched: 0 };
  let mounts: readonly Mount[] = [];
  const known = new FactStore();
  const processes = new ProcessStore();
  const programs = new ProgramStore();
  const denials = new DenialStore();
  const signals = new SignalStore();
  const accesses = new AccessStore();
  const sockets = new SocketStore();
  let inKeyframe = false;
  for (const frame of frames) {
    if (frame?.kind !== 'frame') {
      throw new Error('the recording contains something else than frames');
    }
    // The same steps as in main.ts.
    if (frame.flags & FrameFlags.Keyframe && !inKeyframe) {
      inKeyframe = true;
      store.clear();
      known.clear();
      processes.clear();
      sockets.clear();
    }
    log.apply(store, frame.fsCreates, frame.fsDeletes, 0);
    coverage = frame.coverage ?? coverage;
    mounts = frame.mounts ?? mounts;
    known.apply(frame.facts);
    processes.apply(frame.processes, frame.usage, frame.processEnds, frame.activities);
    sockets.apply(frame.sockets, frame.socketEnds);
    if (frame.pulses !== null) {
      programs.apply(frame.pulses, 0);
      denials.apply(frame.pulses.denials);
      signals.apply(frame.pulses.signals, 0);
      accesses.apply(frame.pulses.accesses, 0);
    }
    if (frame.flags & FrameFlags.KeyframeEnd) {
      inKeyframe = false;
    }
  }
  expect(frames.length).toBeGreaterThan(4);
  expect(canonical(store, coverage, mounts, known, processes, sockets)).toBe(asDecoded(golden));
  if (recording === stormRecording) {
    // This is no state, so the text doesn't have it. See record_small_storm().
    expect(programs.get(2)).toMatchObject({ starts: 2, ends: 1, failures: 1, lastParent: 0 });
    expect(programs.get(2)?.lastExit).toMatchObject({ process: 4, status: 256, lasted: 2.5 });
    expect(programs.get('./a\ufffd')).toMatchObject({ starts: 1, ends: 1, lastParent: 3 });
    expect(programs.lost).toBe(7);
  }
  if (recording === runningRecording) {
    // See record_small_running().
    const [player, shell] = [40, 41].map((pid) =>
      [...processes.byId.values()].find((process) => process.pid === pid),
    );
    expect(signals.of(player?.id ?? 0)).toMatchObject([
      {
        number: 12,
        command: 'player',
        sender: shell?.id,
        senderPid: 41,
        senderCommand: 'sh\ufffd',
      },
    ]);
    expect(signals.victims).toMatchObject([{ process: 0, pid: 999, command: 'big', number: 9 }]);
    expect(accesses.ofProcess(player?.id ?? 0, 0)).toMatchObject([{ written: false }]);
    expect(accesses.ofProcess(0, 0)).toMatchObject([{ file: player?.program, written: true }]);
  }
  if (recording === auditRecording) {
    // Pulses too. See record_small_audit().
    expect(denials.total).toBe(2);
    expect(denials.list()).toMatchObject([
      {
        source: 'test_t',
        target: 'shadow_t',
        targetClass: 'file',
        count: 1,
        last: { process: 2, pid: 20, command: 'cat', name: '/etc/shadow', permissive: false },
      },
      {
        source: 'a\ufffd_t',
        target: 'other_t',
        targetClass: 'dbus',
        last: {
          process: 0,
          pid: 999,
          permissions: 'send_msg',
          permissive: true,
          fromProgram: true,
        },
      },
    ]);
  }
});
