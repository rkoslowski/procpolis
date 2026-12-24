import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { random } from './kit/builder';
import { keepSlots, Writer } from './slots';

const items = (keys: readonly number[]): { key: number }[] => keys.map((key) => ({ key }));

describe('keepSlots', () => {
  it('fills the gaps with what is new', () => {
    const kept = keepSlots(items([1, 2, 3, 4]), items([4, 9, 3, 1]));
    expect(kept.map(({ key }) => key)).toEqual([1, 9, 3, 4]);
  });

  it('shows exactly what is wanted, and moves nothing that can stay', () => {
    const draw = random(7);
    const some = (): number[] =>
      Array.from({ length: 40 }, (_, i) => ({ key: i - 20, order: draw(), isIn: draw() < 0.5 }))
        .filter(({ isIn }) => isIn)
        .sort((a, b) => a.order - b.order)
        .map(({ key }) => key);
    for (let round = 0; round < 200; round++) {
      const [before, after] = [some(), some()];
      const kept = keepSlots(items(before), items(after)).map(({ key }) => key);
      expect([...kept].sort((a, b) => a - b)).toEqual([...after].sort((a, b) => a - b));
      before.slice(0, after.length).forEach((key, i) => {
        if (after.includes(key)) {
          expect(kept[i]).toBe(key);
        }
      });
    }
  });
});

describe('Writer', () => {
  it('sends only the part that changed', () => {
    const attribute = new THREE.BufferAttribute(new Float32Array([0, 0.1, 0.2, 0.3, 0.4, 0.5]), 2);
    const same = new Writer(attribute);
    same.write(0, [0, 0.1, 0.2]);
    expect(same.finish()).toBe(false);
    expect(attribute.version).toBe(0);

    const writer = new Writer(attribute);
    writer.write(0, [0, 0.1, 7, 0.3]);
    writer.write(4, [8, 0.5]);
    expect(writer.finish()).toBe(true);
    expect(attribute.updateRanges).toEqual([{ start: 2, count: 3 }]);
    expect(attribute.version).toBe(1);
    expect([...attribute.array].map((n) => Math.round(n * 10) / 10)).toEqual([
      0, 0.1, 7, 0.3, 8, 0.5,
    ]);
  });
});
