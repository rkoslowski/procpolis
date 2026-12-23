import { describe, expect, it } from 'vitest';

import { FactStore } from '../store/facts';
import { ProcessStore, type Process } from '../store/processes';
import { SignalCause } from '../store/signals';
import { facts, process, rights, rootRights, signal } from '../store/testing';
import { Desk, type Building } from './quarter';
import { townHall } from './town-hall';

/** The buildings of one section, as a plan for these people would have them. */
const section = (name: string, people: readonly Process[], store = new FactStore()): Building[] => {
  const processes = new ProcessStore();
  processes.apply(people, null, null);
  const found = townHall(new Desk(store), processes).sections.find((part) => part.name === name);
  return [...(found?.buildings ?? [])];
};

const only = (buildings: readonly Building[] | undefined, name: string): Building => {
  const found = buildings?.find((building) => building.name === name);
  if (found === undefined) {
    throw new Error(`no building ${name}`);
  }
  return found;
};

describe('control groups', () => {
  const tree = (time: number, readNs: bigint) =>
    facts(
      'control groups',
      {
        '/': {},
        '/app.slice': { memory: 2 ** 34 },
        '/app.slice/app-a\\x2db.scope': { memory: 2 ** 20, 'processor time': time },
        '/app.slice/idle.service': { memory: 2 ** 20, 'processor time': 7 },
      },
      readNs,
    );
  const store = new FactStore();
  store.apply([tree(1, 0n)]);
  store.apply([tree(2.25, 5_000_000_000n)]);
  const people = [
    process(1, { cgroup: '/app.slice/app-a\\x2db.scope' }),
    process(2, { cgroup: '/app.slice/app-a\\x2db.scope' }),
    process(3, { cgroup: '/app.slice' }),
    process(4, { cgroup: '/just made' }),
  ];
  const system = section('System services', people, store);
  const all = only(system, 'The whole system');
  const slice = only(system, 'app.slice');
  const scope = only(slice.inside, 'app-a-b.scope');

  it('has the members of a group, and on a plate everyone below it', () => {
    expect(scope.people).toEqual([1, 2]);
    expect(slice.people).toEqual([3, 1, 2]);
    expect(all.people).toHaveLength(3);
  });

  it('is as high as its memory, and as red as its load', () => {
    expect(scope.height).toBeLessThan(0.1);
    expect(slice.height).toBe(1);
    expect(scope.summary).toBe('2 processes, 1.0 MiB, 25% of a processor');
    expect(scope.shade).toBeCloseTo(0.5);
    expect(only(slice.inside, 'idle.service').shade).toBe('quiet'); // nobody in it
  });

  it('says what a unit is', () => {
    expect(scope.about).toContain('app');
    expect(only(slice.inside, 'idle.service').about).toContain('service');
  });
});

describe('users', () => {
  const store = new FactStore();
  store.apply([
    facts('users', { root: { id: 0 }, nobody: { id: 65534 } }),
    facts('groups', { wheel: { id: 10, members: 'anna,ben' }, unused: { id: 11 } }),
  ]);
  const people = [
    process(1, { rights: rootRights() }),
    process(2, { rights: rights({ uids: [1000, 0, 0, 0], groups: [10] }) }), // setuid
    process(3, { rights: rights({ uids: [525288, 525288, 525288, 525288] }) }),
    process(4), // a thread of the kernel
  ];

  it('has those that run something, with or without a name', () => {
    const users = [
      ...section('People', people, store),
      ...section('Other accounts', people, store),
    ];
    expect(users.map(({ name, people: own }) => [name, own])).toEqual([
      ['root', [1, 2]],
      ['nobody', []],
      ['user 525288', [3]],
    ]);
    expect(only(users, 'nobody').shade).toBe('quiet');
    expect(only(users, 'user 525288').about).toContain('container');
  });

  it('explains groups that give power', () => {
    const groups = section('Groups of users', people, store);
    expect(only(groups, 'wheel').people).toEqual([2]);
    expect(only(groups, 'wheel').about).toContain('sudo');
    expect(only(groups, 'wheel').summary).toBe('anna, ben: 1 process');
    expect(only(groups, 'unused').shade).toBe('quiet');
  });
});

describe('people', () => {
  it('are those who can log in, not accounts of the system', () => {
    const store = new FactStore();
    store.apply([
      facts('users', {
        root: { id: 0, shell: '/bin/bash' },
        anna: { id: 1000, shell: '/bin/zsh' },
        backup: { id: 1005, shell: '/usr/sbin/nologin' },
        web: { id: 990, shell: '/bin/sh' },
        nobody: { id: 65534, shell: '/usr/sbin/nologin' },
      }),
    ]);
    expect(section('People', [], store).map(({ name }) => name)).toEqual(['anna']);
    expect(section('Other accounts', [], store)).toHaveLength(4);
  });
});

const MEMORY = { memory: 1 };
describe('what runs for the user', () => {
  it('is apart from what runs for the system', () => {
    const store = new FactStore();
    store.apply([
      facts('control groups', { '/': MEMORY, '/user.slice': MEMORY, '/system.slice': MEMORY }),
    ]);
    const names = (part: string) => section(part, [], store).map(({ name }) => name);
    expect(names('Your apps')).toEqual(['user.slice']);
    expect(names('System services')).toEqual(['system.slice', 'The whole system']);
  });
});

describe('sudo', () => {
  const store = new FactStore();
  store.apply([
    facts('users', {
      anna: { id: 1000, group: 1000 },
      ben: { id: 1001, group: 1001 },
      cleo: { id: 1002 },
    }),
    facts('groups', { anna: { id: 1000 }, ben: { id: 1001 }, wheel: { id: 10, members: 'anna' } }),
    facts('sudo', {
      '%wheel': { may: 'do everything as root', password: 'asked' },
      ben: { may: 'do everything as root', password: 'not asked' },
      '#1002': { may: 'run some commands', commands: '/usr/bin/systemctl' },
    }),
  ]);
  const users = section('People', [], store);
  const groups = section('Groups of users', [], store);

  it('says who may become root, and through which rule', () => {
    expect(only(users, 'anna').summary).toBe('runs nothing, may become root');
    expect(only(users, 'anna').about).toContain('the rule for %wheel');
    expect(only(users, 'ben').shade).toBe('weak'); // without a password
    expect(only(users, 'ben').summary).toBe('runs nothing, may become root without a password');
    expect(only(users, 'cleo').about).toContain('some commands');
    expect(only(users, 'cleo').facts.map(({ key }) => key)).toContain('commands');
  });

  it('lets the rules, once known, speak for wheel', () => {
    expect(only(groups, 'wheel').about).toContain('Each member may become root with sudo');
    expect(only(groups, 'wheel').facts.map(({ group }) => group)).toContain('sudo');
  });
});

describe('units', () => {
  const store = new FactStore();
  store.apply([
    facts('control groups', {
      '/': {},
      '/system.slice': { memory: 2 ** 21 },
      '/system.slice/web\\x2dserver.service': { memory: 2 ** 20 },
      '/system.slice/db.service': { memory: 2 ** 20 },
    }),
    facts('units', {
      'web\\x2dserver.service': {
        description: 'The web server',
        state: 'active',
        'sub state': 'running',
        after: 'network.target',
      },
      'db.service': { state: 'reloading', 'sub state': 'reload' },
      'remount.service': { state: 'failed', 'sub state': 'failed' },
      'setup.service': { state: 'active', 'sub state': 'exited' },
    }),
  ]);
  const desk = new Desk(store);
  const processes = new ProcessStore();
  processes.apply([process(1, { cgroup: '/system.slice/web\\x2dserver.service' })], null, null);
  const hall = townHall(desk, processes);
  const part = (name: string) => hall.sections.find((s) => s.name === name)?.buildings ?? [];
  const slice = only(part('System services'), 'system.slice');

  it('tells on the building of a group what systemd says about its unit', () => {
    const web = only(slice.inside, 'web-server.service');
    expect(web.about).toContain('The web server. It is running.');
    expect(web.facts.map(({ key }) => key)).toContain('after');
    expect(only(slice.inside, 'db.service').shade).toBe('info'); // changing
  });

  it('puts what failed among the services, and says so in its label', () => {
    const failed = only(part('System services'), 'remount.service');
    expect([failed.label, failed.shade]).toEqual(['remount failed', 'weak']);
    const without = part('Units without processes');
    expect(without.map(({ name, shade }) => [name, shade])).toEqual([['setup.service', 'quiet']]);
    expect(without[0]?.about).toContain('did its work');
  });

  it('leaves no fact of a unit unsorted', () => {
    expect(desk.rest().filter(({ group }) => group === 'units')).toEqual([]);
  });
});

describe('timetable', () => {
  const store = new FactStore();
  store.apply([
    facts('units', {
      'trim.timer': {
        description: 'Trim the disks weekly',
        state: 'active',
        'sub state': 'waiting',
        starts: 'trim.service',
        when: 'Mon *-*-* 00:00:00',
        'catches up': 'a time missed while the computer was off',
      },
    }),
    facts('clock', { 'system clock': { synchronized: 'no', offset: 0.5 } }),
    facts('scheduled jobs', { '/etc/crontab': { jobs: 2 } }),
  ]);
  const desk = new Desk(store);
  const hall = townHall(desk, new ProcessStore());
  const times = hall.sections.find((s) => s.name === 'Timetable')?.buildings ?? [];

  it('has the clock, the timers and the cron jobs', () => {
    expect(times.map(({ name, summary }) => [name, summary])).toEqual([
      ['The clock', 'not synchronized'],
      ['trim.timer', 'Mon *-*-* 00:00:00'],
      ['/etc/crontab', '2 jobs'],
    ]);
    expect(only(times, 'The clock').shade).toBe('weak');
    expect(only(times, 'trim.timer').about).toContain('starts trim.service');
    expect(only(times, 'trim.timer').about).toContain('caught up');
  });

  it('keeps timers out of the units without processes', () => {
    const without = hall.sections.find((s) => s.name === 'Units without processes');
    expect(without?.buildings).toEqual([]);
    expect(desk.rest()).toEqual([]);
  });
});

describe('logins and frozen groups', () => {
  const store = new FactStore();
  store.apply([
    facts('users', { anna: { id: 1000 } }),
    facts('sessions', {
      '2': { 'user ID': 1000, kind: 'wayland', class: 'user', seat: 'seat0' },
      '3': { 'user ID': 1000, kind: 'unspecified', class: 'manager' },
      '9': {
        'user ID': 1000,
        kind: 'tty',
        class: 'user',
        from: '192.0.2.7',
        'logged in through': 'sshd',
      },
    }),
    facts('control groups', {
      '/app.slice': { memory: 2 ** 21 },
      '/app.slice/app-x.scope': { memory: 2 ** 20, frozen: 'yes' },
    }),
  ]);
  const desk = new Desk(store);
  const hall = townHall(desk, new ProcessStore());
  const part = (name: string) => hall.sections.find((s) => s.name === name)?.buildings ?? [];

  it('tells on a user how and from where it is logged in', () => {
    const anna = only(part('People'), 'anna');
    expect(anna.about).toContain(
      'Logged in: a desktop (Wayland) on seat0; its own systemd, which runs its services; a terminal from 192.0.2.7, through sshd.',
    );
    expect(anna.facts.filter(({ group }) => group === 'sessions')).toHaveLength(12);
  });

  it('shows a frozen group as frozen', () => {
    const app = only(only(part('System services'), 'app.slice').inside, 'app-x.scope');
    expect(app.shade).toBe('info');
    expect(app.summary.startsWith('frozen')).toBe(true);
    expect(app.about).toContain('frozen');
  });
});

it('shows whom the kernel ended because memory ran out', () => {
  const victim = { ...signal({ command: 'browser', cause: SignalCause.OutOfMemory }), at: 1 };
  const hall = townHall(new Desk(new FactStore()), new ProcessStore(), [], [victim, victim]);
  const crashes = hall.sections.find(({ name }) => name === 'Crashes');
  expect(crashes?.buildings).toMatchObject([
    { name: 'browser', summary: 'ended for lack of memory, 2 times', shade: 'weak' },
  ]);
});
