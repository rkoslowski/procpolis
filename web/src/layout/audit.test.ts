import { describe, expect, it } from 'vitest';

import { DenialStore, type Denial } from '../store/denials';
import { FactStore } from '../store/facts';
import { facts } from '../store/testing';
import { auditOffice, pavilion } from './audit';
import { Desk } from './quarter';

const denial = (values: Partial<Denial> = {}): Denial => ({
  process: 0,
  pid: 1,
  command: 'cat',
  permissions: 'read',
  targetClass: 'file',
  source: 'system_u:system_r:test_t:s0',
  target: 'system_u:object_r:shadow_t:s0',
  name: '',
  permissive: false,
  fromProgram: false,
  ...values,
});

const office = (store: FactStore) => auditOffice(new Desk(store)).buildings;

describe('the denials', () => {
  it('are one refusal per rule, with every permission it was refused', () => {
    const denials = new DenialStore();
    denials.apply([
      denial(),
      denial({ permissions: 'read open', pid: 2 }),
      denial({ target: 'system_u:object_r:etc_t:s0' }),
    ]);
    expect(denials.total).toBe(3);
    expect(denials.list()).toMatchObject([
      { source: 'test_t', target: 'shadow_t', count: 2, last: { pid: 2 } },
      { source: 'test_t', target: 'etc_t', count: 1 },
    ]);
    expect([...(denials.list()[0]?.permissions ?? [])]).toEqual(['read', 'open']);
  });

  it('are grouped by profile and path for AppArmor, whose rules know no types', () => {
    const denials = new DenialStore();
    const refused = { source: 'who', permissions: 'open' };
    denials.apply([
      denial({ ...refused, target: '/etc/passwd', name: '/etc/passwd' }),
      denial({ ...refused, target: '/etc/passwd', name: '/etc/passwd' }),
      denial({ ...refused, target: '/etc/a:b:c:d', permissive: true }),
    ]);
    expect(denials.list()).toMatchObject([
      { source: 'who', target: '/etc/passwd', count: 2 },
      { source: 'who', target: '/etc/a:b:c:d', count: 1 },
    ]);
    const [noted, refusal] = pavilion([], denials.list(), 0).buildings;
    expect(refusal?.about).toContain('AppArmor in the kernel refused who to open /etc/passwd');
    expect(noted?.about).toContain('Its profile only notes');
  });

  it('forget the rule seen longest ago when there are too many', () => {
    const denials = new DenialStore();
    for (let i = 0; i <= 1000; i++) {
      denials.apply([denial({ targetClass: `class${String(i)}` })]);
    }
    denials.apply([denial({ targetClass: 'class1' })]);
    denials.apply([denial({ targetClass: 'new' })]);
    const classes = denials.list().map(({ targetClass }) => targetClass);
    expect(classes).toHaveLength(1000);
    expect(classes).not.toContain('class0');
    expect(classes).not.toContain('class2');
    expect(classes).toContain('class1');
  });
});

describe('the audit log', () => {
  it('says whether the log is read, so that no refusals doesn’t look like nothing refused', () => {
    const unread = new FactStore();
    unread.apply([facts('audit', { '': { watched: 0 } })]);
    expect(office(unread)).toMatchObject([{ name: 'Nobody reads the log' }]);
    expect(office(new FactStore())).toEqual([]); // an old recording
  });

  it('has a line per type of record', () => {
    const store = new FactStore();
    store.apply([
      facts('audit', { '': { watched: 1 }, USER_AVC: { records: 3 }, AVC: { records: 2 } }),
    ]);
    expect(office(store).map(({ name }) => name)).toEqual([
      'The kernel copies its log',
      'AVC',
      'USER_AVC',
    ]);
  });
});

describe('the visitor pavilion', () => {
  it('has a line per rule that was broken, and knows whether that is news', () => {
    const denials = new DenialStore();
    denials.apply([denial({ process: 5 }), denial({ permissive: true, targetClass: 'dir' })], 100);
    const at = (now: number) => pavilion([], denials.list(), now);
    expect(at(110).summary).toBe('0 security modules, 1 thing refused');
    // What was only noted is no reason for an alarm.
    expect(at(110).buildings.map(({ pace }) => pace)).toEqual([0, 1]);
    expect(at(200).buildings.map(({ pace }) => pace)).toEqual([0, 0]);
    expect(at(110).buildings).toMatchObject([
      { name: 'test_t → shadow_t', summary: 'noted once: read on dir', shade: 'info' },
      { name: 'test_t → shadow_t', summary: 'refused once: read on file', people: [5] },
    ]);
  });
});
