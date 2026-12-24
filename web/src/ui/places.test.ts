import { expect, it } from 'vitest';

import { planQuarters } from '../layout/civic';
import { placeQuarters } from '../layout/civic-layout';
import { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';
import { FactStore, type Fact } from '../store/facts';
import { facts } from '../store/testing';
import { formatDuration, formatFact } from './format';
import { inspectPlace, neighbors } from './places';

const fact = (value: number | string, unit: FactUnit, counter = false): Fact => ({
  item: '',
  key: '',
  value,
  unit,
  counter,
});

it('writes facts with their unit', () => {
  expect(formatFact(fact(1536, FactUnit.Bytes), null)).toBe('1.5 KiB');
  expect(formatFact(fact(3.2e9, FactUnit.Hertz), null)).toBe('3.2 GHz');
  expect(formatFact(fact(41.85, FactUnit.Celsius), null)).toBe('41.85 °C');
  expect(formatFact(fact(1e300, FactUnit.UnixTime), null)).toBe('unknown');
  expect(formatFact(fact('a‮b', FactUnit.None), null)).not.toContain('‮');
});

it('writes counters as rates', () => {
  expect(formatFact(fact(5000, FactUnit.None, true), null)).toBe('5,000 in total');
  expect(formatFact(fact(5000, FactUnit.None, true), 2.25)).toBe('2.3 per second (5,000 in total)');
  expect(formatFact(fact(4096, FactUnit.Bytes, true), 2048)).toBe(
    '2.0 KiB per second (4.0 KiB in total)',
  );
  expect(formatFact(fact(90, FactUnit.Seconds, true), 0.5)).toBe(
    '50% of the time (1 min 30 s in total)',
  );
});

it('writes durations with two units', () => {
  expect(formatDuration(1.25)).toBe('1.3 s');
  expect(formatDuration(3600 * 5 + 60)).toBe('5 h 1 min');
  expect(formatDuration(86400 * 3 + 3600 * 4)).toBe('3 d 4 h');
});

it('leads from the index to a quarter, to a building, and back', () => {
  const store = new FactStore();
  store.apply([
    facts('security', { SELinux: { value: 'enforcing' }, lockdown: { value: 'none' } }),
    facts('modules', { 'evil‮name': { size: 4096 } }),
  ]);
  const plan = placeQuarters(planQuarters(store));
  const index = plan.places.filter(({ section }) => section === null);
  expect(index.map(({ quarter }) => quarter.name)).toEqual(['Reichstag']);

  const at = (id: string | null | undefined) => {
    const place = plan.places.find((p) => p.id === id);
    if (place === undefined) {
      throw new Error('no such place');
    }
    return place;
  };
  // First what needs attention, then the parts of the quarter.
  const inside = neighbors(plan, at(index[0]?.id));
  expect(inside.map(({ name }) => name)).toEqual(['lockdown', 'Protections', 'Modules']);
  expect(inside[0]?.detail).toBe('none (could be stronger)');

  const lockdown = at(inside[0]?.id);
  expect(inspectPlace(lockdown, store)).toContainEqual(['Value', 'none']);
  const back = neighbors(plan, lockdown);
  expect(back.map(({ name }) => name)).toEqual(['Protections']);
  expect(neighbors(plan, at(back[0]?.id)).map(({ name }) => name)).toEqual([
    'Reichstag',
    'lockdown',
    'SELinux',
  ]);
  const modules = neighbors(plan, at(inside[2]?.id));
  expect(modules.map(({ name }) => name)).toEqual(['Reichstag', 'evil⟨U+202E⟩name']);
});

it('leads from a device to its driver, and back', () => {
  const store = new FactStore();
  store.apply([
    facts('modules', { amdgpu: { size: 4096 }, usbhid: { size: 4096 }, xhci: { size: 4096 } }),
    facts('pci devices', {
      '0000:01:00.0': { model: 'Radeon', driver: 'amdgpu', module: 'amdgpu' },
      '0000:02:00.0': { model: 'Fast disk', driver: 'nvme', module: 'nvme' }, // built into the kernel
    }),
    facts('usb devices', { '1-2': { model: 'Keyboard', module: 'usbhid, xhci' } }),
    facts('gpus', { card1: { driver: 'amdgpu', device: '0000:01:00.0' } }),
    facts('block devices', { nvme0n1: { kind: 'disk', size: 1e12, behind: '0000:02:00.0' } }),
  ]);
  const plan = placeQuarters(planQuarters(store));
  const from = (id: string): string[] => {
    const place = plan.places.find((p) => p.id === id);
    return place === undefined
      ? ['no such place']
      : neighbors(plan, place).map((item) => String(item.id));
  };
  const [radeon, disk] = ['pci devices/0000:01:00.0', 'pci devices/0000:02:00.0'];
  expect(from(radeon)).toEqual(expect.arrayContaining(['modules/amdgpu', 'gpus/card1']));
  expect(from('modules/amdgpu')).toContain(radeon);
  expect(from('gpus/card1')).toContain(radeon);
  expect(from('usb devices/1-2')).toEqual(
    expect.arrayContaining(['modules/usbhid', 'modules/xhci']),
  );
  expect(from('block devices/nvme0n1')).toContain(disk);
  expect(from(disk)).toContain('block devices/nvme0n1');
  expect(from(disk).filter((id) => id.startsWith('modules/'))).toEqual([]);
});
