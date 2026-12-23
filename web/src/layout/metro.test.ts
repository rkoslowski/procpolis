import { describe, expect, it } from 'vitest';

import { expectSound, factsOf, many, modelsIn, quarterOf, thing } from './landmark-testing';
import { placeMetro } from './metro';
import type { Building } from './quarter';

const GROUND = { x: 1.83, z: -0.86, width: 0.2, depth: 0.3 };
const device = (id: string, facts: Record<string, string>, inside?: Building[]): Building =>
  thing(id, { facts: factsOf(facts), shade: 'plain', ...(inside && { inside }) });
const plan = (...disks: Building[]) => placeMetro(quarterOf({ Disks: disks }), GROUND);

const FILES = device('files', { kind: 'encrypted (LUKS)', filesystem: 'btrfs' });
const UNLOCKED = device('unlocked', { kind: 'partition', filesystem: 'crypto_LUKS' }, [FILES]);
const LOCKED = device('locked', { kind: 'partition', filesystem: 'crypto_LUKS' });

describe('placeMetro', () => {
  it.each([0, 1, 4, 30])('has a place on its ground for %i of everything', (n) => {
    const sections = {
      Disks: Array.from({ length: n }, (_, i) =>
        thing(`disk${String(i)}`, { inside: many(`part${String(i)}`, i + 1) }),
      ),
      'Other block devices': many('loop', n),
      'Something new': [thing('else')],
    };
    expectSound(placeMetro(quarterOf(sections), GROUND), GROUND, sections);
  });

  it('puts what is made from a device on top of it', () => {
    const { places } = plan(device('disk', { kind: 'disk' }, [UNLOCKED]));
    const box = (id: string) => places.find((place) => place.id === id)?.box;
    const top = (id: string) => (box(id)?.base ?? 0) + (box(id)?.height ?? 0);
    expect(box('unlocked')?.base).toBeCloseTo(top('disk'));
    expect(box('files')?.base).toBeCloseTo(top('unlocked'));
  });

  it('closes the vault of what nobody has unlocked', () => {
    const all = plan(device('disk', { kind: 'disk' }, [UNLOCKED, LOCKED]));
    expect(modelsIn(all, 'vaultDoor').map(({ place }) => place)).toEqual(['locked']);
    expect(modelsIn(all, 'vaultOpen').map(({ place }) => place)).toEqual(['unlocked']);
  });

  it('drives the train of a disk that is read or written, with its lights on', () => {
    const all = plan(thing('idle', { pace: 0 }), thing('busy', { pace: 0.5 }));
    const trains = (model: 'metroCar' | 'metroLight') =>
      new Map(modelsIn(all, model).map(({ place, move }) => [place, move?.pace]));
    expect(trains('metroCar').get('idle')).toBe(0);
    expect(trains('metroCar').get('busy')).toBeGreaterThan(0);
    expect([...trains('metroLight').keys()]).toEqual(['busy']);
    for (const { box, move } of modelsIn(all, 'metroCar')) {
      // It never leaves the ground of its quarter.
      expect(box.x - (move?.reach ?? 0)).toBeGreaterThanOrEqual(GROUND.x);
      expect(box.x + box.width + (move?.reach ?? 0)).toBeLessThanOrEqual(GROUND.x + GROUND.width);
    }
  });

  it('has stairs to the street only from where files are mounted', () => {
    const unused = thing('unused', { shade: 'quiet' });
    const swap = device('swap', { filesystem: 'swap' });
    const all = plan(device('disk', { kind: 'disk' }, [UNLOCKED, unused, swap]));
    expect(modelsIn(all, 'metroStairs').map(({ place }) => place)).toEqual(['files']);
    expect(modelsIn(all, 'stationLight').map(({ place }) => place)).not.toContain('unused');
  });
});
