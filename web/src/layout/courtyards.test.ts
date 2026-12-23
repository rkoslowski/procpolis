import { describe, expect, it } from 'vitest';

import { placeCourtyards } from './courtyards';
import { expectSound, many, modelsIn, quarterOf, thing } from './landmark-testing';

const GROUND = { x: 1.31, z: -0.86, width: 0.22, depth: 0.3 };
const inContainers = (...buildings: ReturnType<typeof thing>[]) =>
  placeCourtyards(quarterOf({ Containers: buildings }), GROUND);

describe('placeCourtyards', () => {
  it.each([0, 1, 7, 60])('has a place on its ground for %i of everything', (n) => {
    const sections = {
      Containers: many('containers', n, { shade: 'weak', people: [1] }),
      'Flatpak apps': many('flatpak', n, { people: [1, 2] }),
      'Virtual machines': many('machines', n),
      Sandboxes: many('sandboxes', n),
      'Something new': [thing('else')],
    };
    expectSound(placeCourtyards(quarterOf(sections), GROUND), GROUND, sections);
  });

  it('breaks the wall of what can reach the host', () => {
    const plan = inContainers(thing('out', { shade: 'weak' }), thing('in', { shade: 'good' }));
    expect(modelsIn(plan, 'courtBreach').map(({ place }) => place)).toEqual(['out']);
    expect(modelsIn(plan, 'courtWall').map(({ place }) => place)).toEqual(['in']);
  });

  it('opens the gate of a toolbox to your home', () => {
    const plan = inContainers(
      thing('box', { summary: 'toolbox from fedora, 3 processes' }),
      thing('web', { summary: 'Podman container from toolbox, 1 process' }),
    );
    expect(modelsIn(plan, 'gateHome').map(({ place }) => place)).toEqual(['box']);
    expect(modelsIn(plan, 'gateShut').map(({ place }) => place)).toEqual(['web']);
  });

  it('lights windows only where somebody lives', () => {
    const plan = inContainers(thing('full', { people: [1, 2] }), thing('empty', { people: [] }));
    expect(new Set(modelsIn(plan, 'courtWindow').map(({ place }) => place))).toEqual(
      new Set(['full']),
    );
  });

  it('gives a sandbox a panel of fence for each of its own namespaces', () => {
    const plan = placeCourtyards(
      quarterOf({ Sandboxes: [thing('a', { height: 3 / 8 }), thing('b', { height: 1 })] }),
      GROUND,
    );
    const panels = modelsIn(plan, 'penPanel').map(({ place }) => place);
    expect(panels.filter((place) => place === 'a')).toHaveLength(3);
    expect(panels.filter((place) => place === 'b')).toHaveLength(8);
  });
});
