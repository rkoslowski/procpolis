import { describe, expect, it } from 'vitest';

import { expectSound, many, modelsIn, plotOf, quarterOf, thing } from './landmark-testing';
import type { Shade } from './quarter';
import { MODELS, placeReichstag, RIBS } from './reichstag';

const GROUND = plotOf('Reichstag');
const plan = (sections: Parameters<typeof quarterOf>[0]) =>
  placeReichstag(quarterOf(sections), GROUND);

describe('placeReichstag', () => {
  it.each([1, 13, 90, 700])('has a place on its ground for %i of everything', (n) => {
    const sections = {
      Protections: [...many('protections', n, { shade: 'good' }), thing('security/SELinux')],
      Doors: many('doors', n),
      Kernel: [thing('kernel/')],
      Modules: many('modules', n),
      'Visitor pavilion': many('visitors', n),
      Dome: many('dome', n),
      Repairs: many('repairs', n),
      'Kernel threads': [thing('threads', { level: 0.5 })],
      'Something new': [thing('else')],
    };
    expectSound(plan(sections), GROUND, sections);
  });

  it('says by the height of a bollard and its ring whether a protection holds', () => {
    const [good, weak, off] = (['good', 'weak', 'info'] as const).map((shade: Shade) => {
      const sections = { Protections: [thing('x', { shade })] };
      return {
        top: modelsIn(plan(sections), 'bollard')[0]?.box.base ?? 0,
        rings: modelsIn(plan(sections), 'bollardRing').map(({ tint }) => tint),
      };
    });
    expect(good?.top).toBeGreaterThan(weak?.top ?? Infinity);
    expect(weak?.top).toBeGreaterThan(off?.top ?? Infinity);
    expect([good?.rings, weak?.rings, off?.rings]).toEqual([['good'], ['weak'], []]);
  });

  it('has a window for every module: lit when it is used, and orange without a signature', () => {
    const windows = modelsIn(
      plan({
        Modules: [
          thing('used', { level: 1 }),
          thing('loaded', { level: 0 }),
          thing('unsigned', { level: 0, shade: 'weak' }),
        ],
      }),
      'officeWindow',
    );
    expect(windows.map(({ place, tint, lit }) => [place, tint, lit])).toEqual([
      ['used', 'light', true],
      ['loaded', undefined, undefined],
      ['unsigned', 'weak', true],
    ]);
  });

  it('makes the office building longer for more modules, and leaves it out without any', () => {
    const wings = (n: number) =>
      modelsIn(plan({ Modules: many('m', n) }), 'officeWing', 'officeHall').length;
    expect([0, 48, 49].map(wings)).toEqual([0, 2, 3]);
  });

  it('flashes at the pavilion only when something was refused just now', () => {
    const edge = (pace: number) =>
      modelsIn(plan({ 'Visitor pavilion': [thing('x', { pace })] }), 'pavilionEdge')[0];
    expect(edge(0)?.lit).toBeUndefined();
    expect(edge(1)).toMatchObject({ tint: 'alarm', lit: true, move: { kind: 'blink' } });
  });

  it('lights more windows of the house the more the threads of the kernel work', () => {
    const lit = (level: number) =>
      modelsIn(plan({ 'Kernel threads': [thing('threads', { level })] }), 'parliament')[0]
        ?.windows ?? 0;
    expect(lit(0.02)).toBeGreaterThan(lit(0));
    expect(lit(1)).toBeGreaterThan(lit(0.02));
    expect(modelsIn(plan({}), 'parliament')[0]?.windows).toBe(0);
  });

  it('darkens the pane of a hole that is open', () => {
    const all = plan({ Dome: [thing('hole', { shade: 'weak' })] });
    expect(modelsIn(all, 'darkPane')).toHaveLength(1);
    expect(modelsIn(all, 'pane')).toHaveLength(RIBS - 1);
  });

  it('lights the cone red while the kernel writes errors', () => {
    const cone = (shade: Shade) =>
      modelsIn(plan({ Kernel: [thing('kernel/', { shade })] }), 'cone')[0];
    expect(cone('good')?.lit).toBeUndefined();
    expect(cone('weak')).toMatchObject({ tint: 'alarm', lit: true });
  });

  it('has a ground as large as its plot', () => {
    expect(MODELS.site[0]).toBeCloseTo(GROUND.width / 0.5);
    expect(MODELS.site[2]).toBeCloseTo(GROUND.depth / 0.5);
  });
});
