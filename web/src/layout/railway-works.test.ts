import { describe, expect, it } from 'vitest';

import { expectSound, factsOf, many, modelsIn, quarterOf, thing } from './landmark-testing';
import { placeRailwayWorks } from './railway-works';
import type { Building } from './quarter';

const GROUND = { x: 1.56, z: -0.86, width: 0.24, depth: 0.3 };
const usb = (name: string, behind = '', more: Partial<Building> = {}): Building =>
  thing(`usb devices/${name}`, { facts: factsOf({ behind }), shade: 'plain', ...more });

describe('placeRailwayWorks', () => {
  it.each([0, 1, 13, 90])('has a place on its ground for %i of everything', (n) => {
    const sections = {
      'PCI devices': many('pci', n, { summary: 'PCI bridge' }),
      'USB devices': many('usb', n, { height: 0.02 }),
      'Input devices': many('input', n),
      'Cameras and microphones': many('watch', n, { people: [1] }),
      'Firmware updates': many('updates', n),
      'Something new': [thing('else')],
    };
    expectSound(placeRailwayWorks(quarterOf(sections), GROUND), GROUND, sections);
  });

  it('runs a cable from each device to what it is plugged into', () => {
    const devices = [usb('1-2.1', '1-2'), usb('usb1'), usb('1-2', 'usb1'), usb('usb2')];
    const plan = placeRailwayWorks(quarterOf({ 'USB devices': devices }), GROUND);
    expect(modelsIn(plan, 'deviceCable')).toHaveLength(2);
    expect(modelsIn(plan, 'usbHub', 'bench').map(({ place }) => place)).toEqual(
      ['usb1', '1-2', '1-2.1', 'usb2'].map((name) => `usb devices/${name}`),
    );
  });

  it('keeps devices that claim to be behind each other', () => {
    const plan = placeRailwayWorks(
      quarterOf({ 'USB devices': [usb('1-1', '1-2'), usb('1-2', '1-1')] }),
      GROUND,
    );
    expect(modelsIn(plan, 'bench')).toHaveLength(2);
  });

  it('shows a red light while a camera is open, and only a footprint of what is gone', () => {
    const plan = placeRailwayWorks(
      quarterOf({
        'Cameras and microphones': [
          thing('seen', { people: [7], summary: 'camera' }),
          thing('unseen', { people: [], summary: 'camera' }),
        ],
        'USB devices': [usb('1-1', '', { height: 0.02, shade: 'quiet' })],
      }),
      GROUND,
    );
    expect(modelsIn(plan, 'onAir').map(({ place }) => place)).toEqual(['seen']);
    expect(modelsIn(plan, 'footprint')).toHaveLength(1);
    expect(modelsIn(plan, 'deviceLamp')).toEqual([]);
  });
});
