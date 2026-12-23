import { describe, expect, it } from 'vitest';

import { expectSound, factsOf, many, modelsIn, quarterOf, thing } from './landmark-testing';
import type { Building } from './quarter';
import { MODELS, placeRotesRathaus } from './rotes-rathaus';

const GROUND = { x: -1.03, z: -0.94, width: 0.35, depth: 0.38 };
const plan = (sections: Parameters<typeof quarterOf>[0]) =>
  placeRotesRathaus(quarterOf(sections), GROUND);
const from = (group: string, values: Parameters<typeof factsOf>[0]) =>
  factsOf(values).map((fact) => ({ ...fact, group }));
const root = (...inside: Building[]) => ({ 'Control groups': [thing('/', { inside })] });

describe('placeRotesRathaus', () => {
  it.each([0, 1, 13, 200])('has a place on its ground for %i of everything', (n) => {
    const sections = {
      'Control groups': [
        thing('/', {
          inside: [
            ...many('group', n, { height: 1 }),
            thing('slice', {
              inside: [thing('inner', { inside: many('deep', n) }), ...many('b', n)],
            }),
          ],
        }),
      ],
      Timetable: [thing('clock/system clock', { shade: 'good' }), ...many('timers', n)],
      'Units without processes': many('units', n),
      Journal: many('journal', n, { height: 0.6, shade: 'weak' }),
      Crashes: many('crashes', n, { height: 0.6, shade: 'weak' }),
      Registry: [thing('lives/', { shade: 'info' }), ...many('programs', n, { height: 1 })],
      Users: many('users', n, { height: 1 }),
      'Groups of users': many('groups', n, { height: 1 }),
      'Something new': [thing('else')],
    };
    expectSound(plan(sections), GROUND, sections);
  });

  it('puts a block of flats on the square of the group it is in', () => {
    const { places } = plan(root(thing('leaf')));
    const [square, leaf] = ['/', 'leaf'].map((id) => places.find((place) => place.id === id)?.box);
    expect(leaf?.base).toBeCloseTo((square?.base ?? 0) + (square?.height ?? 0));
  });

  it('lights more floors for more load, and none in a group that is idle or empty', () => {
    const lit = (shade: Building['shade']) =>
      modelsIn(plan(root(thing('a', { height: 1, shade }))), 'flatsLight').length;
    expect(lit(0)).toBe(0);
    expect(lit('quiet')).toBe(0);
    expect(lit(0.5)).toBeGreaterThan(0);
    expect(lit(1)).toBeGreaterThan(lit(0.5));
  });

  it('marks what failed, what changes, what is frozen and what complains', () => {
    const marks = (more: Partial<Building>) =>
      modelsIn(plan(root(thing('a', more))), 'beacon', 'iceCap', 'complaintFlag').map(
        ({ model, tint }) => [model, tint],
      );
    expect(marks({})).toEqual([]);
    expect(marks({ shade: 'weak', facts: from('units', { state: 'failed' }) })).toEqual([
      ['beacon', 'alarm'],
    ]);
    expect(marks({ shade: 'info', facts: from('units', { state: 'activating' }) })).toEqual([
      ['beacon', 'info'],
    ]);
    expect(marks({ shade: 'info', facts: from('control groups', { frozen: 'yes' }) })).toEqual([
      ['iceCap', undefined],
    ]);
    expect(marks({ shade: 'weak', facts: from('journal', { errors: 2 }) })).toEqual([
      ['complaintFlag', 'weak'],
    ]);
    expect(marks({ facts: from('journal', { warnings: 2 }) })).toEqual([
      ['complaintFlag', 'light'],
    ]);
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

  it('has a longer line on the board for a program that is started more often', () => {
    const [few, often] = modelsIn(
      plan({ Registry: [thing('a', { height: 0.1 }), thing('b', { height: 0.9 })] }),
      'boardBar',
    );
    expect(often?.box.width).toBeGreaterThan(few?.box.width ?? Infinity);
  });

  it('lights the houses of users who run something, and opens the door of a root without a password', () => {
    const all = plan({
      Users: [thing('idle'), thing('busy', { people: [1] }), thing('open', { shade: 'weak' })],
    });
    expect(modelsIn(all, 'userLight').map(({ place }) => place)).toEqual(['busy']);
    expect(modelsIn(all, 'userDoor').map(({ place }) => place)).toEqual(['open']);
  });

  it('has a ground as large as its plot', () => {
    expect(MODELS.townSite[0]).toBeLessThanOrEqual(GROUND.width / 0.0018);
    expect(MODELS.townSite[2]).toBeLessThanOrEqual(GROUND.depth / 0.0018);
  });
});
