import { expect, it } from 'vitest';

import { personSpot, processOf } from '../layout/people';
import { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';
import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import { FactStore } from '../store/facts';
import { FsStore } from '../store/fs-store';
import { ProcessStore, type Process } from '../store/processes';
import { SocketStore } from '../store/sockets';
import { activity, columns, dir, facts, file, pass, process } from '../store/testing';
import {
  busiest,
  describeSchedule,
  formatLoad,
  inspectProcess,
  libraryUsers,
  processName,
  relatives,
} from './process';

const inspected = (subject: Process, uptime?: number): Map<string, string> => {
  const processes = new ProcessStore();
  processes.apply([subject], pass(1, { [subject.id]: { user: 90, memory: 2048 } }), null);
  const facts = new FactStore();
  if (uptime !== undefined) {
    const value = {
      item: '',
      key: 'uptime',
      value: uptime,
      unit: FactUnit.Seconds,
      counter: false,
    };
    facts.apply([{ name: 'load', readNs: 0n, facts: [value] }]);
  }
  return new Map(inspectProcess(subject, processes, facts, new SocketStore()));
};

it('tells a process from everything else that one can point at', () => {
  expect(processOf(personSpot(7))).toBe(7);
  expect(processOf('memory/all')).toBeNull();
  expect(processOf(7)).toBeNull(); // a file
  expect(processOf(null)).toBeNull();
});

it('completes the names that the kernel cut off', () => {
  const exe = '/usr/libexec/gnome-session-binary';
  expect(processName(process(1, { name: 'gnome-session-b', exe }))).toBe('gnome-session-binary');
  expect(processName(process(1, { name: 'Web Content', exe }))).toBe('Web Content');
  expect(processName(process(1, { name: 'a\u202eb' }))).toBe('a⟨U+202E⟩b');
});

it('writes command lines with clear borders between the arguments', () => {
  const command = (text: string) => inspected(process(1, { command: text })).get('Command');
  expect(command('sh\0-c\0echo hi\0\0')).toBe("sh -c 'echo hi'");
  expect(command('grep\0\0a.txt\0')).toBe("grep '' a.txt");
  expect(command('sshd: somebody [priv]\0')).toBe('sshd: somebody [priv]');
  expect(command('a\0b\u202e\0')).toBe("a 'b⟨U+202E⟩'");
  expect(command('')).toBeUndefined();
});

it('shows what is known, and leaves out what is not', () => {
  const facts = inspected(process(1, { started: 40, root: '/srv/jail' }), 100);
  expect(facts.get('Running for')).toBe('1 min 0 s');
  expect(facts.get('Root folder')).toBe('/srv/jail');
  expect(facts.get('Load')).toBe('load not known yet');
  expect(facts.get('Memory')).toBe('2.0 KiB');
  expect(facts.has('Program')).toBe(false);

  const thread = inspected(process(1, { flags: ProcessFlags.KernelThread }));
  expect(thread.has('Memory')).toBe(false);
  expect(thread.has('Running for')).toBe(false);
  expect(thread.get('Note')).toContain('kernel');
});

it('writes small loads with more digits', () => {
  const digits = [0, 0.0123, 0.5, 3.2].map((load) => formatLoad(load).split(' ')[0]);
  expect(digits).toEqual(['0%', '1.2%', '50%', '320%']);
});

it('lists the busiest first, then the largest', () => {
  const processes = new ProcessStore();
  const people = [1, 2, 3, 4].map((id) => process(id));
  processes.apply(people, pass(1, { 1: {}, 2: {}, 3: { memory: 10 }, 4: {} }), null);
  processes.apply([], pass(2, { 2: { user: 0.5 } }), null);
  const names = (limit: number) => busiest([1, 2, 3, 4, 99], processes, limit).map((p) => p.name);
  expect(names(10)).toEqual(['p2', 'p3', 'p1', 'p4']);
  expect(names(2)).toEqual(['p2', 'p3']);
});

it('leads from a process to its program, its parent and its children', () => {
  const files = new FsStore();
  files.applyCreates(columns([dir(1, 0, '/usr'), file(2, 1, 1024, 'bash')]));
  const processes = new ProcessStore();
  const shell = process(11, { program: 2, parent: 10 });
  processes.apply([process(10), shell, process(12, { parent: 11 })], null, null);
  expect(
    relatives(shell, processes, files, new FactStore()).map(({ id, name }) => [id, name]),
  ).toEqual([
    [2, 'Program: bash'],
    [personSpot(10), 'Started by: p10'],
    [personSpot(12), 'Child: p12'],
  ]);
});

it('leads to whom it shares memory and pipes with, and to the files it locks', () => {
  const files = new FsStore();
  files.applyCreates(columns([dir(1, 0, '/srv'), file(2, 1, 1024, 'a.db')]));
  const processes = new ProcessStore();
  processes.apply([process(10), process(11), process(12)], null, null, [
    activity(10, { pipes: [5n], memory: [{ inode: 3n, name: 'frames', size: 4096 }] }),
    activity(11, { pipes: [5n] }),
    activity(12, { memory: [{ inode: 3n, name: 'frames', size: 4096 }] }),
  ]);
  const known = new FactStore();
  known.apply([
    facts('file locks', {
      '/srv/a.db': { 'locked for writing by': '1010' },
      '/gone.db': { 'locked for writing by': '1010' }, // not in the city: nowhere to lead
    }),
  ]);
  const shell = processes.byId.get(10);
  if (shell === undefined) {
    throw new Error('no process');
  }
  expect(
    relatives(shell, processes, files, known).map(({ id, name, detail }) => [id, name, detail]),
  ).toEqual([
    [personSpot(12), 'Shares memory with: p12', '4.0 KiB of memory (frames)'],
    [personSpot(11), 'Pipe to: p11', '1 pipe'],
    [2, 'Lock: a.db', '/srv/a.db'],
  ]);
});

it('says which input devices and eBPF programs a process holds', () => {
  const processes = new ProcessStore();
  processes.apply([process(1)], null, null, [
    activity(1, {
      inputs: [3, 9],
      bpfPrograms: [
        { id: 7, kind: 8 },
        { id: 9, kind: 8 },
      ],
      bpfMaps: 1,
      virtualMachines: 1,
      virtualProcessors: 2,
    }),
  ]);
  const known = new FactStore();
  known.apply([
    facts('input devices', { event3: { name: 'A keyboard', kind: 'keyboard' } }),
    facts('bus names', {
      'org.example.Web': { process: 1001 }, // the PID, not the ID
      'org.example.Admin': { process: 1001 },
      'org.example.Other': { process: 1 },
    }),
  ]);
  const subject = processes.byId.get(1);
  if (subject === undefined) {
    throw new Error('no process');
  }
  const lines = new Map(inspectProcess(subject, processes, known, new SocketStore()));
  expect(lines.get('Reads input from')).toBe('A keyboard (keyboard), event9');
  expect(lines.get('eBPF')).toBe('2 programs: filters the packets of a control group. 1 map');
  expect(lines.get('Runs')).toBe('1 virtual machine with 2 processors');
  expect(lines.get('Names on the system bus')).toBe('org.example.Admin, org.example.Web');
});

it('says how the scheduler treats a process, but only if that is special', () => {
  expect(describeSchedule(process(1))).toBeNull();
  expect(describeSchedule(process(1, { nice: 19 }))).toContain('lets others go first');
  expect(describeSchedule(process(1, { nice: -11 }))).toContain('goes before others (nice -11');
  const realtime = describeSchedule(process(1, { policy: 1, realtimePriority: 99 }));
  expect(realtime).toContain('real-time (FIFO)');
  expect(realtime).toContain('priority 99 of 99');
  expect(describeSchedule(process(1, { policy: 77 }))).toBe('policy 77');
});

it('knows who has loaded a library, also after the process has ended', () => {
  const processes = new ProcessStore();
  processes.apply([process(1, { libraries: [7, 8] }), process(2, { libraries: [7] })], null, null);
  expect(libraryUsers(7, processes, 10).map(({ id }) => processOf(id))).toEqual([1, 2]);
  expect(processes.takeTouchedPrograms().sort()).toEqual([7, 8]);
  processes.apply([process(1, { libraries: [8] })], null, null);
  expect(processes.usersOf(7)).toEqual([2]);
  expect(processes.isLoaded(8)).toBe(true);
  processes.apply([], null, new Uint32Array([1, 2]));
  expect(processes.isLoaded(7) || processes.isLoaded(8)).toBe(false);
});

it('names the camera and the microphone that a process has open', () => {
  const processes = new ProcessStore();
  const subject = process(1);
  const holds = activity(1, { cameras: [1], microphones: [256, 770] });
  processes.apply([subject], null, null, [holds]);
  const known = new FactStore();
  known.apply([
    facts('cameras and microphones', {
      video1: { kind: 'camera', name: 'Front' },
      pcmC1D0c: { kind: 'microphone', name: 'Analog' },
    }),
  ]);
  const lines = new Map(inspectProcess(subject, processes, known, new SocketStore()));
  expect(lines.get('Camera and microphone')).toBe('it has Front, Analog, pcmC3D2c open');
});
