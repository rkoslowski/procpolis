import { expect, it } from 'vitest';

import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import { SeccompMode } from '../protocol/generated/procpolis/proto/seccomp-mode.js';
import { FactStore } from '../store/facts';
import { ProcessStore, type Process } from '../store/processes';
import { facts, process, rights, rootRights } from '../store/testing';
import { inspectRights } from './rights';

const known = new FactStore();
known.apply([
  facts('users', { root: { id: 0 }, 'an\u202ena': { id: 1000 } }),
  facts('groups', { wheel: { id: 10 } }),
]);

/** The rights of a process next to others. */
const inspected = (subject: Process, ...others: Process[]): Map<string, string> => {
  const processes = new ProcessStore();
  processes.apply([subject, ...others], null, null);
  return new Map(inspectRights(subject, processes, known));
};

it('says who a process belongs to', () => {
  const own = inspected(process(1, { rights: rights({ gids: [1, 10, 1, 1], groups: [10, 99] }) }));
  expect(own.get('User')).toBe('an⟨U+202E⟩na (1000)');
  expect(own.get('Groups')).toBe('wheel (10), 99');
  expect(own.has('Started by')).toBe(false);
  const setuid = inspected(process(1, { rights: rootRights({ uids: [1000, 0, 0, 0] }) }));
  expect(setuid.get('User')).toBe('root (0)');
  expect(setuid.get('Started by')).toContain('1000');
  const inside = inspected(process(1, { rights: rights({ uidMap: [0, 1000, 1] }) }));
  expect(inside.get('User')).toContain('called 0 in there');
  expect(inside.get('Users in there')).toBe('0 is 1000');
});

it('writes a set of capabilities the shorter way', () => {
  const set = (effective: bigint) =>
    inspected(process(1, { rights: rights({ effective }) })).get('Capabilities');
  const all = (1n << 41n) - 1n;
  expect(set(0n)).toBe('none');
  expect(set(all)).toBe('all 41');
  expect(set(all & ~1n)).toBe('all except cap_chown');
  expect(set(3n)).toBe('cap_chown, cap_dac_override (2 of 41)');
});

it('shows the other sets only if they say something', () => {
  const plain = inspected(process(1, { rights: rights() }));
  for (const label of ['Can switch on', 'Can pass on', 'Always passes on', 'Never more than']) {
    expect(plain.has(label)).toBe(false);
  }
  const special = inspected(
    process(1, { rights: rights({ permitted: 1n, inheritable: 2n, ambient: 4n, bounding: 7n }) }),
    process(2, { rights: rights() }),
  );
  expect(special.get('Can switch on')).toContain('cap_chown');
  expect(special.get('Can pass on')).toContain('cap_dac_override');
  expect(special.get('Always passes on')).toContain('cap_dac_read_search');
  expect(special.get('Never more than')).toContain('(3 of 41)');
});

it('says what a process has for itself', () => {
  const shared = [1, 2, 3, 4, 5, 6, 7, 8];
  const own = [1, 2, 30, 40, 5, 6, 7, 8];
  const subject = process(1, { rights: rights({ namespaces: own }) });
  const first = process(2, { pid: 1, rights: rights({ namespaces: shared }) });
  expect(inspected(subject, first).get('Has its own')).toBe('files (mnt), network (net)');
  expect(inspected(first, subject).get('Has its own')).toContain('nothing');
  // Without the first process, it is what most have.
  const others = [3, 4].map((id) => process(id, { rights: rights({ namespaces: shared }) }));
  expect(inspected(subject, ...others).get('Has its own')).toBe('files (mnt), network (net)');
  expect(inspected(process(1, { rights: rights() })).get('Has its own')).toContain('hidden');
});

it('explains filters, and says nothing about threads of the kernel', () => {
  const seccomp = { seccomp: SeccompMode.Filter, seccompFilters: 2, noNewPrivs: true };
  const filtered = inspected(process(1, { rights: rights(seccomp) }));
  expect(filtered.get('System calls')).toContain('2 filters');
  expect(filtered.get('New rights')).toContain('can’t');
  expect(filtered.get('Safety')).toMatch(/^In a sandbox\. /);
  expect(inspected(process(1, { flags: ProcessFlags.KernelThread })).size).toBe(0);
});
