import { describe, expect, it } from 'vitest';

import { DenialStore, type Denial } from '../store/denials';
import { FactStore } from '../store/facts';
import { facts } from '../store/testing';
import { auditOffice } from './audit';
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

const office = (store: FactStore, refusals = new DenialStore()) =>
  auditOffice(new Desk(store), refusals.list());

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

describe('the audit office', () => {
  it('says whether the log is read, so that no refusals doesn’t look like nothing refused', () => {
    const unread = new FactStore();
    unread.apply([facts('audit', { '': { watched: 0 } })]);
    expect(office(unread)[0]?.buildings).toMatchObject([{ name: 'Nobody reads the log' }]);
    expect(office(new FactStore())[0]?.buildings).toEqual([]); // an old recording
  });

  it('has a building per type of record, and per rule that was broken', () => {
    const store = new FactStore();
    store.apply([
      facts('audit', { '': { watched: 1 }, USER_AVC: { records: 3 }, AVC: { records: 2 } }),
    ]);
    const denials = new DenialStore();
    denials.apply([denial({ process: 5 }), denial({ permissive: true, targetClass: 'dir' })]);
    const [records, refusals] = office(store, denials);
    expect(records?.buildings.map(({ name }) => name)).toEqual([
      'The kernel copies its log',
      'AVC',
      'USER_AVC',
    ]);
    expect(refusals?.buildings).toMatchObject([
      { name: 'test_t → shadow_t', summary: 'noted once: read on dir', shade: 'info' },
      { name: 'test_t → shadow_t', summary: 'refused once: read on file', people: [5] },
    ]);
  });
});
