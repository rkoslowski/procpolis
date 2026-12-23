import { describe, expect, it } from 'vitest';

import { expectSound, factsOf, many, modelsIn, quarterOf, thing, plotOf } from './landmark-testing';
import type { Building } from './quarter';
import { MODELS, placeRotesRathaus } from './rotes-rathaus';

const GROUND = plotOf('Town hall');
const plan = (sections: Parameters<typeof quarterOf>[0]) =>
  placeRotesRathaus(quarterOf(sections), GROUND);
const from = (group: string, values: Parameters<typeof factsOf>[0]) =>
  factsOf(values).map((fact) => ({ ...fact, group }));
/** A group that uses so much memory. */
const group = (id: string, memory: number, more: Partial<Building> = {}) =>
  thing(id, { facts: from('control groups', { memory }), ...more });

describe('placeRotesRathaus', () => {
  it.each([0, 1, 13, 200])('has a place on its ground for %i of everything', (n) => {
    const groups = (id: string) =>
      Array.from({ length: n }, (_, i) => group(`${id}/${String(i)}`, 1 + i, { height: 1 }));
    const sections = {
      'Your apps': [
        thing('user', { inside: [...groups('a'), thing('b', { inside: groups('b') })] }),
      ],
      'System services': groups('c'),
      Timetable: [thing('clock/system clock', { shade: 'good' }), ...many('timers', n)],
      Crashes: many('crashes', n, { height: 0.6, shade: 'weak' }),
      People: many('people', n, { height: 1 }),
      'Other accounts': many('accounts', n),
      'Something new': [thing('else')],
    };
    expectSound(plan(sections), GROUND, sections);
  });

  it('has a high-rise for the ten groups that use the most memory, and for what failed', () => {
    const inside = Array.from({ length: 30 }, (_, i) => group(`g${String(10 + i)}`, i + 1));
    const failed = thing('broken', { facts: from('units', { state: 'failed' }) });
    const { places } = plan({ 'Your apps': [thing('user', { inside: [...inside, failed] })] });
    const ids = places.flatMap(({ building }) => building?.id ?? []);
    expect(ids).toHaveLength(10);
    expect(ids).toContain('broken');
    expect(ids).toContain('g39');
    // Neither the group around them nor one that uses little.
    expect(ids).not.toContain('user');
    expect(ids).not.toContain('g10');
  });

  it('is higher with more memory, and lights more floors for more load', () => {
    const lit = (shade: Building['shade']) =>
      modelsIn(plan({ 'Your apps': [group('a', 1, { height: 1, shade })] }), 'flatsLight').length;
    expect(lit(0)).toBe(0);
    expect(lit('quiet')).toBe(0);
    expect(lit(0.5)).toBeGreaterThan(0);
    expect(lit(1)).toBeGreaterThan(lit(0.5));
    const high = (height: number) =>
      plan({ 'Your apps': [group('a', 1, { height })] }).places.at(-1)?.box.height ?? 0;
    expect(high(0.9)).toBeGreaterThan(high(0.2));
  });

  it('has the timer that runs next in front, and it alone shines', () => {
    const timer = (id: string, next?: number) =>
      thing(id, { facts: next === undefined ? [] : from('units', { next }) });
    const all = plan({ Timetable: [timer('never'), timer('late', 90), timer('soon', 10)] });
    const panels = modelsIn(all, 'timerPanel');
    expect(panels.map(({ place }) => place)).toEqual(['soon', 'late', 'never']);
    expect(panels.map(({ lit }) => lit)).toEqual([true, undefined, undefined]);
    expect(panels[0]?.turn).toBe(0);
  });

  it('shows in the tower whether the clock is right', () => {
    const tint = (shade: Building['shade']) =>
      modelsIn(plan({ Timetable: [thing('clock/system clock', { shade })] }), 'towerClock')[0]
        ?.tint;
    expect([tint('good'), tint('weak')]).toEqual(['good', 'weak']);
    expect(modelsIn(plan({}), 'rathausTower')).toHaveLength(1);
    expect(modelsIn(plan({}), 'towerClock')).toEqual([]);
  });

  it('lights the houses of people who run something, and opens the door of a root without a password', () => {
    const all = plan({
      People: [thing('idle'), thing('busy', { people: [1] }), thing('open', { shade: 'weak' })],
    });
    expect(modelsIn(all, 'userLight').map(({ place }) => place)).toEqual(['busy']);
    expect(modelsIn(all, 'userDoor').map(({ place }) => place)).toEqual(['open']);
  });

  it('has a ground as large as its plot', () => {
    expect(MODELS.townSite[0]).toBeCloseTo(GROUND.width / 0.5);
    expect(MODELS.townSite[2]).toBeCloseTo(GROUND.depth / 0.5);
  });
});
