import { describe, expect, it } from 'vitest';

import { FactStore } from '../store/facts';
import { ProcessStore, type Process } from '../store/processes';
import { activity, facts, process, rights } from '../store/testing';
import { compoundsQuarter } from './compounds';
import { Desk, type Building } from './quarter';

/** The buildings of one section, as a plan for these people would have them. */
const section = (name: string, people: readonly Process[], store = new FactStore()): Building[] => {
  const processes = new ProcessStore();
  processes.apply(people, null, null);
  const found = compoundsQuarter(new Desk(store), processes).sections.find(
    (part) => part.name === name,
  );
  return [...(found?.buildings ?? [])];
};

const only = (buildings: readonly Building[] | undefined, name: string): Building => {
  const found = buildings?.find((building) => building.name === name);
  if (found === undefined) {
    throw new Error(`no building ${name}`);
  }
  return found;
};

describe('Flatpak apps', () => {
  const store = new FactStore();
  store.apply([
    facts('flatpak apps', {
      'org.example.Notes': { runtime: 'org.freedesktop.Platform 26.08', user: 1000, files: 'home' },
      'org.example.Calm': { user: 1000, sockets: 'wayland' },
    }),
  ]);
  const scope = (app: string) => `/user.slice/app.slice/app-flatpak-${app}-1.scope`;
  const people = [
    process(1, { pid: 1, rights: rights({ namespaces: [1, 2, 3, 4, 5, 6, 7, 8] }) }),
    process(2, {
      cgroup: scope('org.example.Notes'),
      rights: rights({ namespaces: [1, 2, 30, 4, 5, 6, 71, 8] }),
    }),
  ];
  const apps = section('Flatpak apps', people, store);

  it('are one compound each, red when a permission leads out', () => {
    expect(apps.map(({ name, people: own, shade }) => [name, own, shade])).toEqual([
      ['org.example.Notes', [2], 'weak'],
      ['org.example.Calm', [], 'good'],
    ]);
    expect(only(apps, 'org.example.Notes').summary).toBe(
      'Flatpak app on org.freedesktop.Platform 26.08, 1 process',
    );
    expect(only(apps, 'org.example.Notes').about).toContain('next login');
    expect(section('Sandboxes', people, store)).toEqual([]);
  });
});

it('has a building for each process that runs a virtual machine', () => {
  const processes = new ProcessStore();
  processes.apply(
    [
      process(1, { command: 'qemu-system-x86_64\0-name\0guest=demo,debug-threads=on\0' }),
      process(2),
    ],
    null,
    null,
    [activity(1, { virtualMachines: 1, virtualProcessors: 4 })],
  );
  const found = compoundsQuarter(new Desk(new FactStore()), processes).sections.find(
    ({ name }) => name === 'Virtual machines',
  );
  expect(found?.buildings.map(({ name, summary, people: own }) => [name, summary, own])).toEqual([
    ['demo', '1 virtual machine with 4 processors', [1]],
  ]);
});

describe('containers', () => {
  const store = new FactStore();
  store.apply([
    facts('containers', {
      ab12: {
        name: 'dev',
        user: 1000,
        image: 'demo:1',
        kind: 'distrobox',
        privileged: 'yes',
        'own namespaces': 'mount, user',
        'host folders': '/ → /run/host/\n',
      },
      cd34: {
        name: 'web',
        user: 1000,
        kind: 'container',
        'own namespaces': 'ipc, mount, network, pid, user',
        seccomp: 'yes',
      },
      ef56: { name: 'theirs', user: 0, kind: 'container' },
    }),
  ]);
  const scope = (id: string) => `/user.slice/libpod-${id}.scope/container`;
  const inBox = (namespaces: number[]) => ({
    rights: rights({ namespaces, uidMap: [0, 1000, 1] }),
  });
  const people = [
    process(1, { pid: 1, rights: rights({ namespaces: [1, 2, 3, 4, 5, 6, 7, 8] }) }),
    process(2, { cgroup: scope('ab12'), ...inBox([1, 2, 30, 4, 5, 6, 71, 8]) }),
    process(3, { cgroup: scope('ab12'), ...inBox([1, 2, 30, 4, 5, 6, 71, 8]) }),
    process(4, { cgroup: scope('cd34'), ...inBox([1, 2, 31, 41, 51, 6, 72, 8]) }),
  ];
  const boxes = section('Containers', people, store);

  it('are one compound each, with the processes of its control group', () => {
    expect(boxes.map(({ name, people: own }) => [name, own])).toEqual([
      ['dev', [2, 3]],
      ['web', [4]],
      ['theirs', []],
    ]);
    expect(only(boxes, 'dev').summary).toBe('distrobox from demo:1, 2 processes');
  });

  it('are red when they reach the host', () => {
    expect(only(boxes, 'dev').shade).toBe('weak');
    expect(only(boxes, 'dev').about).toContain('whole file system');
    expect(only(boxes, 'web').shade).toBe('good');
    expect(only(boxes, 'theirs').shade).toBe('info');
    expect(only(boxes, 'theirs').about).toContain('could not be read');
  });

  it('take their facts, and leave their processes out of the other sandboxes', () => {
    expect(only(boxes, 'dev').facts.find(({ key }) => key === 'host folders')?.value).toBe(
      '/ → /run/host/',
    );
    expect(section('Sandboxes', people, store)).toEqual([]);
  });
});

describe('sandboxes', () => {
  const inside = (namespaces: number[], values = {}) => ({
    rights: rights({ namespaces, ...values }),
  });
  const system = [1, 2, 3, 4, 5, 6, 7, 8];
  const people = [
    process(1, { pid: 1, ...inside(system) }),
    process(2, inside(system)),
    process(3, { started: 9, ...inside([1, 2, 30, 4, 5, 6, 7, 8]) }),
    process(4, { started: 5, ...inside([1, 2, 30, 4, 5, 6, 7, 8]) }),
    process(5, inside([1, 2, 31, 41, 51, 6, 71, 8], { uidMap: [0, 1000, 1] })),
    process(6, { rights: rights() }), // hidden from us
  ];

  it('are what doesn’t share everything with the system', () => {
    const boxes = section('Sandboxes', people);
    expect(boxes.map(({ name, people: own }) => [name, own])).toEqual([
      ['p4', [4, 3]], // named after the one that has run longest
      ['p5', [5]],
    ]);
    expect(only(boxes, 'p4').about).toContain('Has its own: files.');
    expect(only(boxes, 'p5').about).toContain('container');
    expect(only(boxes, 'p5').about).toContain('0 is 1000');
    expect(only(boxes, 'p5').height).toBe(0.5);
  });
});
