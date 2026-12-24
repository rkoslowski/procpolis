import { describe, expect, it } from 'vitest';

import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import { SeccompMode } from '../protocol/generated/procpolis/proto/seccomp-mode.js';
import { FactStore } from './facts';
import { checkProcess, Standing } from './process-check';
import type { Process } from './processes';
import { activity, facts, process, rights, rootRights } from './testing';

const system = (selinux = 'enforcing'): FactStore => {
  const store = new FactStore();
  store.apply([facts('security', { SELinux: { value: selinux } })]);
  return store;
};

const check = (values: Partial<Process>, selinux?: string) =>
  checkProcess(process(1, { exe: '/usr/bin/x', rights: rights(), ...values }), system(selinux));

const confined = { label: 'system_u:system_r:avahi_t:s0' };
const filtered = { seccomp: SeccompMode.Filter, noNewPrivs: true };
const bounded = { bounding: 0x1fn };

describe('a process with the rights of root', () => {
  it.each([
    ['without any limit', {}, Standing.Weak],
    ['with rules in SELinux', confined, Standing.Powerful],
    ['with a profile in AppArmor', { label: 'rsyslogd (enforce)' }, Standing.Powerful],
    ['with a profile that only complains', { label: 'x (complain)' }, Standing.Weak],
    ['with a filter', filtered, Standing.Powerful],
    ['with fewer rights for good', bounded, Standing.Powerful],
    ['that only can’t gain more', { noNewPrivs: true }, Standing.Weak],
    ['with rules that forbid nothing', { label: 'a:b:unconfined_service_t:s0' }, Standing.Weak],
  ])('%s', (_, limits, standing) => {
    expect(check({ rights: rootRights(limits) }).standing).toBe(standing);
  });

  it('is not limited by rules that are switched off', () => {
    expect(check({ rights: rootRights(confined) }, 'permissive').standing).toBe(Standing.Weak);
  });

  it('can have another name: one strong right is enough', () => {
    const { standing, reasons } = check({ rights: rights({ permitted: 1n << 19n }) });
    expect(standing).toBe(Standing.Weak);
    expect(reasons[0]).toContain('cap_sys_ptrace');
    // Opening a port below 1024 is no way to the rest.
    expect(check({ rights: rights({ permitted: 1n << 10n }) }).standing).toBe(Standing.Ordinary);
  });

  it('is harmless if it has them only in its container', () => {
    const inside = rights({ permitted: (1n << 41n) - 1n, uidMap: [0, 1000, 1] });
    expect(check({ rights: inside }).standing).toBe(Standing.Sandboxed);
  });
});

it('doesn’t count a container that reaches the host as a sandbox', () => {
  const store = system();
  store.apply([
    facts('containers', {
      ab12: {
        name: 'dev',
        user: 1000,
        kind: 'distrobox',
        privileged: 'yes',
        'own namespaces': 'user',
      },
      cd34: {
        name: 'web',
        user: 1000,
        kind: 'container',
        'own namespaces': 'pid, user, network',
        seccomp: 'yes',
      },
    }),
  ]);
  const inside = (id: string) =>
    checkProcess(
      process(1, {
        exe: '/usr/bin/x',
        cgroup: `/user.slice/libpod-${id}.scope/container`,
        rights: rights({ uidMap: [0, 1000, 1] }),
      }),
      store,
    );
  expect(inside('ab12').standing).toBe(Standing.Ordinary);
  expect(inside('ab12').reasons.join()).toContain('distrobox dev, which doesn’t keep it apart');
  expect(inside('cd34').standing).toBe(Standing.Sandboxed);
  store.apply([facts('flatpak apps', { 'org.example.App': { user: 1000, files: 'host' } })]);
  const app = checkProcess(
    process(2, {
      exe: '/app/bin/x',
      cgroup: '/app.slice/app-flatpak-org.example.App-1.scope',
      rights: rights(filtered),
    }),
    store,
  );
  expect(app.standing).toBe(Standing.Ordinary);
  expect(app.reasons.join()).toContain('Flatpak app org.example.App, which doesn’t keep it apart');
});

it('knows ordinary programs and sandboxes', () => {
  expect(check({}).standing).toBe(Standing.Ordinary);
  expect(check({ rights: rights(filtered) }).standing).toBe(Standing.Sandboxed);
});

it.each<[string, Partial<Process>]>([
  ['deleted', { flags: ProcessFlags.ProgramDeleted }],
  ['never a file', { exe: '/memfd:x', flags: ProcessFlags.ProgramDeleted }],
  ['everyone can write to', { exe: '/dev/shm/x' }],
  ['watches', { tracer: 5 }],
  ['SELinux has no rules', { rights: rights({ label: 'a:b:unconfined_service_t:s0' }) }],
])('notices a program that is suspicious: %s', (word, values) => {
  const { standing, reasons } = check(values);
  expect(standing).toBe(Standing.Weak);
  expect(reasons).toHaveLength(1);
  expect(reasons.join()).toContain(word);
});

it('never calls something harmless that it can’t see', () => {
  expect(check({ flags: ProcessFlags.Hidden }).standing).toBe(Standing.Unknown);
  expect(check({ rights: null }).standing).toBe(Standing.Unknown);
  expect(check({ flags: ProcessFlags.KernelThread, rights: null }).standing).toBe(Standing.Unknown);
  // What is visible is enough.
  const limited = { flags: ProcessFlags.Hidden, rights: rootRights(confined) };
  expect(check(limited).standing).toBe(Standing.Powerful);
  expect(check({ flags: ProcessFlags.Hidden, rights: rootRights() }).standing).toBe(Standing.Weak);
});

it('notes X11, without calling the program weak for it', () => {
  const program = process(1, { exe: '/usr/bin/x', rights: rights() });
  const { standing, reasons } = checkProcess(program, system(), { displays: ['X11'] });
  expect(standing).toBe(Standing.Ordinary);
  expect(reasons.join(' ')).toContain('X11');
  expect(
    checkProcess(program, system(), { displays: ['Wayland'] }).reasons.join(' '),
  ).not.toContain('X11');
});

it('worries about whoever reads a keyboard, unless it is the desktop', () => {
  const known = system();
  known.apply([
    facts('input devices', {
      event3: { name: 'A keyboard', kind: 'keyboard' },
      event4: { name: 'A mouse', kind: 'mouse' },
    }),
  ]);
  const reads = (exe: string, inputs: number[]) =>
    checkProcess(process(1, { exe, rights: rights() }), known, {
      activity: activity(1, { inputs }),
    });
  expect(reads('/home/someone/logger', [3]).standing).toBe(Standing.Weak);
  expect(reads('/home/someone/logger', [4]).standing).toBe(Standing.Ordinary); // a mouse
  expect(reads('/usr/bin/gnome-shell', [3, 4]).standing).toBe(Standing.Ordinary);
  expect(reads('/opt/gnome-shell', [3]).standing).toBe(Standing.Weak); // only the name
});

it('counts the protections of systemd as a limit, and names them', () => {
  const store = system('permissive');
  const protections = 'a, b, c, d, e, f, g, h';
  store.apply([
    facts('units', {
      'web.service': { 'runs as': 'root', protected: protections, unprotected: 'i' },
      'open.service': { 'runs as': 'root', unprotected: protections },
    }),
  ]);
  const inService = (unit: string) =>
    checkProcess(
      process(1, { exe: '/usr/bin/x', rights: rootRights(), cgroup: `/system.slice/${unit}` }),
      store,
    );
  const locked = inService('web.service');
  expect(locked.standing).toBe(Standing.Powerful);
  expect(locked.reasons.join(' ')).toContain('the protections of systemd');
  expect(locked.reasons.join(' ')).toContain('8 of 9 protections; not: i.');
  expect(inService('open.service').standing).toBe(Standing.Weak);
});
