import { describe, expect, it } from 'vitest';

import { placeTerminal } from './container-terminal';
import { expectSound, many, modelsIn, plotOf, quarterOf, thing } from './landmark-testing';

const GROUND = plotOf('Container terminal');
const place = (sections: Parameters<typeof quarterOf>[0]) =>
  placeTerminal(quarterOf(sections), GROUND);
const placesOf = (pieces: ReturnType<typeof modelsIn>) => pieces.map((piece) => piece.place);

describe('placeTerminal', () => {
  it.each([
    [0, 0],
    [1, 1],
    [3, 0],
    [0, 2],
    [12, 4],
  ])('has room for %i containers and %i virtual machines on its ground', (boxes, machines) => {
    const sections = {
      Containers: many('containers', boxes, { shade: 'weak' }),
      'Virtual machines': many('machines', machines),
      'Flatpak apps': many('flatpak', boxes),
      'Container images': many('images', 4 * boxes),
      'Image storage': many('storage', Math.min(1, boxes)),
    };
    expectSound(place(sections), GROUND, sections);
  });

  it('puts many together', () => {
    const plan = place({
      Containers: many('containers', 90),
      'Virtual machines': many('machines', 90),
      'Flatpak apps': many('flatpak', 90),
      'Container images': many('images', 900),
    });
    expect(modelsIn(plan, 'cargoShut').length).toBeLessThanOrEqual(12);
    expect(modelsIn(plan, 'cargoCold').length).toBeLessThanOrEqual(4);
    expect(modelsIn(plan, 'appParcel').length).toBeLessThanOrEqual(12);
  });

  it('opens the doors, or the lid, of what leads out', () => {
    const plan = place({
      Containers: [thing('out', { shade: 'weak' }), thing('in', { shade: 'good' })],
      'Flatpak apps': [thing('app out', { shade: 'weak' }), thing('app in', { shade: 'good' })],
    });
    expect(placesOf(modelsIn(plan, 'cargoAjar', 'cargoGlow'))).toEqual(['out', 'out']);
    expect(placesOf(modelsIn(plan, 'cargoShut'))).toEqual(['in']);
    expect(placesOf(modelsIn(plan, 'appParcelOpen', 'appParcelGlow'))).toEqual([
      'app out',
      'app out',
    ]);
    expect(placesOf(modelsIn(plan, 'appParcel'))).toEqual(['app in']);
  });

  it('opens the side of a toolbox, which shares your home', () => {
    const plan = place({
      Containers: [
        thing('box', { summary: 'toolbox from fedora, 3 processes' }),
        thing('web', { summary: 'Podman container from toolbox, 1 process' }),
      ],
    });
    const open = modelsIn(plan, 'cargoOpenBlue', 'cargoOpenGreen', 'cargoOpenOcher');
    expect(placesOf(open)).toEqual(['box']);
  });

  it('has one sandpit for all other sandboxes, or none', () => {
    const plan = place({ Sandboxes: many('sandboxes', 7) });
    expect(modelsIn(plan, 'sandpit')).toHaveLength(1);
    expect(plan.places.filter(({ building }) => building !== null)).toEqual([]);
    expect(modelsIn(place({ Containers: many('containers', 1) }), 'sandpit')).toEqual([]);
  });

  it('stacks images as high as their disk space, and gives the crane to the largest storage', () => {
    const plan = place({
      'Container images': [thing('small', { height: 0.2 }), thing('large', { height: 0.9 })],
      'Image storage': [thing('mine'), thing('theirs')],
    });
    const levels = (id: string) =>
      modelsIn(plan, 'crateBlue', 'crateRed', 'crateSand').filter((piece) => piece.place === id)
        .length;
    expect(levels('large')).toBeGreaterThan(2 * levels('small'));
    expect(placesOf(modelsIn(plan, 'portalCrane'))).toEqual(['mine']);
  });
});
