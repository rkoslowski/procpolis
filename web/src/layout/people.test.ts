import { describe, expect, it } from 'vitest';

import { ProcessFlags } from '../protocol/generated/procpolis/proto/process-flags.js';
import { FsStore } from '../store/fs-store';
import { ProcessStore } from '../store/processes';
import { columns, dir, file, pass, process } from '../store/testing';
import { PeopleLayout, sortPeople, type Person, type Square } from './people';

it('sends everyone to where their program is, and the others to a place of their own', () => {
  const files = new FsStore();
  files.applyCreates(columns([dir(1, 0), file(2, 1)]));
  const processes = new ProcessStore();
  processes.apply(
    [
      process(10, { program: 2 }),
      process(11, { program: 2, flags: ProcessFlags.ProgramDeleted }), // it has another name there
      process(12, { flags: ProcessFlags.KernelThread }),
      process(13, { flags: ProcessFlags.Hidden }),
      process(14, { flags: ProcessFlags.ProgramDeleted }),
      process(15),
      process(16, { program: 99 }), // a file the browser hasn't heard of
    ],
    null,
    null,
  );
  expect(sortPeople(processes, files)).toEqual({
    atHome: new Map([[files.indexOf(2), [10, 11]]]),
    staff: [12],
    hidden: [13],
    homeless: [14],
    foreign: [15, 16],
  });
});

describe('PeopleLayout', () => {
  const square = (people: readonly number[], width = 10, depth = 10): Square => ({
    key: 'roof',
    box: { x: 100, z: 200, width, depth, base: 3, height: 4 },
    people,
  });
  const places = (people: readonly Person[]) =>
    new Map(
      people.map(({ id, box: { x, z, width, depth } }) => [id, [x + width / 2, z + depth / 2]]),
    );
  const ids = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

  it('lets people stand on top, inside the edges and not inside each other', () => {
    const processes = new ProcessStore();
    const memory = { 1: { memory: 2 ** 40 }, 2: { memory: 2 ** 40 }, 3: { memory: 0 } };
    processes.apply(
      ids(3).map((id) => process(id)),
      pass(1, memory),
      null,
    );
    for (const [count, width, depth] of [
      [1, 10, 10],
      [3, 10, 1],
      [17, 4, 9],
      [600, 30, 20],
    ] as const) {
      const people = new PeopleLayout().place([square(ids(count), width, depth)], processes);
      expect(people).toHaveLength(count);
      people.forEach(({ box }, i) => {
        expect(box.base).toBe(7);
        expect(box.x).toBeGreaterThanOrEqual(100);
        expect(box.x + box.width).toBeLessThanOrEqual(100 + width);
        expect(box.z).toBeGreaterThanOrEqual(200);
        expect(box.z + box.depth).toBeLessThanOrEqual(200 + depth);
        for (const { box: other } of people.slice(0, i)) {
          const apart =
            Math.abs(box.x + box.width / 2 - other.x - other.width / 2) * 2 + 1e-9 >=
              box.width + other.width ||
            Math.abs(box.z + box.depth / 2 - other.z - other.depth / 2) * 2 + 1e-9 >=
              box.depth + other.depth;
          expect(apart).toBe(true);
        }
      });
    }
  });

  it('shows memory as height', () => {
    const processes = new ProcessStore();
    processes.apply(
      ids(3).map((id) => process(id)),
      pass(1, { 1: { memory: 1e5 }, 2: { memory: 1e8 }, 3: { memory: 1e10 } }),
      null,
    );
    const heights = new PeopleLayout()
      .place([square(ids(3))], processes)
      .map(({ box }) => box.height);
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
    expect(new Set(heights).size).toBe(3);
  });

  it('moves nobody when somebody else leaves or arrives', () => {
    const layout = new PeopleLayout();
    const processes = new ProcessStore();
    const before = places(layout.place([square([1, 2, 3, 4, 5])], processes));
    const after = places(layout.place([square([1, 3, 4, 5])], processes));
    expect([...after]).toEqual([...before].filter(([id]) => id !== 2));
    const later = places(layout.place([square([1, 3, 4, 5, 6])], processes));
    expect(later.get(6)).toEqual(before.get(2)); // the place that was free
    expect(later.get(5)).toEqual(before.get(5));
  });
});
