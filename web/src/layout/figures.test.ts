import { describe, expect, it } from 'vitest';

import { ProcessStore, type Usage } from '../store/processes';
import { SocketStore } from '../store/sockets';
import { FsStore } from '../store/fs-store';
import { activity, columns, dir, file, process } from '../store/testing';
import { figuresOf, lapLength, stepAt } from './figures';

const usage = (state: string, user = 0, memory = 0): Usage => ({
  user,
  system: 0,
  memory,
  threads: 1,
  state,
});

function city() {
  const files = new FsStore();
  files.applyCreates(columns([dir(1, 0), file(2, 1)]));
  const processes = new ProcessStore();
  const look = (at: number, usages: Record<number, Usage>) => {
    processes.apply(
      [],
      {
        readNs: BigInt(at * 1e9),
        entries: Object.entries(usages).map(([id, u]) => ({ id: Number(id), ...u })),
      },
      null,
    );
  };
  const figure = (id: number) => {
    const found = figuresOf(processes, files, new SocketStore(), 0).find((one) => one.id === id);
    if (found === undefined) {
      throw new Error('no such figure');
    }
    return found;
  };
  return { files, processes, look, figure };
}

describe('figuresOf', () => {
  it('shows every process once, at its home', () => {
    const { files, processes } = city();
    processes.apply([process(10, { program: 2 }), process(11), process(12)], null, null);
    const figures = figuresOf(processes, files, new SocketStore(), 0);
    expect(figures.map(({ id }) => id)).toEqual([10, 11, 12]);
    expect(figures[0]?.home).toBe(files.indexOf(2));
  });

  it('sits while it waits, and walks faster the more it works', () => {
    const { processes, look, figure } = city();
    processes.apply([process(10), process(11), process(12)], null, null);
    look(1, { 10: usage('S'), 11: usage('S'), 12: usage('S') });
    look(2, { 11: usage('S', 0.1), 12: usage('S', 0.9) });
    expect(figure(10)).toMatchObject({ pose: 'sits', speed: 0 });
    expect(figure(11).pose).toBe('walks');
    expect(figure(12).speed).toBeGreaterThan(figure(11).speed);
    expect(figure(11).speed).toBeGreaterThan(0);
  });

  it('stands if it is stuck or stopped, and is a ghost once it has ended', () => {
    const { processes, look, figure } = city();
    processes.apply([process(10), process(11), process(12)], null, null);
    look(1, { 10: usage('D'), 11: usage('T'), 12: usage('Z') });
    expect(figure(10)).toMatchObject({ pose: 'stands', isStuck: true, isGhost: false });
    expect(figure(11)).toMatchObject({ pose: 'stands', isStuck: false, isGhost: false });
    expect(figure(12)).toMatchObject({ pose: 'stands', isGhost: true });
  });

  it('is taller with more memory, and carries a box while it uses a disk', () => {
    const { processes, look, figure } = city();
    const at = (id: number, seconds: number, read: number) =>
      activity(id, { readNs: BigInt(seconds * 1e9), read, written: 0 });
    processes.apply([process(10), process(11)], null, null, [at(10, 1, 0), at(11, 1, 5)]);
    processes.apply([], null, null, [at(10, 2, 100), at(11, 2, 5)]);
    look(1, { 10: usage('S', 0, 2 ** 20), 11: usage('S', 0, 2 ** 30) });
    expect(figure(11).size).toBeGreaterThan(figure(10).size);
    expect([figure(10).carries, figure(11).carries]).toEqual([true, false]);
  });
});

describe('stepAt', () => {
  const house = { x: 10, z: 20, width: 7, depth: 5 };
  const lap = lapLength(house, 1);

  it('starts in front of the house and goes to the right', () => {
    expect(stepAt(house, 1, 0)).toEqual({ x: 9, z: 26, ahead: Math.PI / 2 });
    expect(stepAt(house, 1, 4).x).toBe(13);
  });

  it('stays at its distance from the walls, moves evenly and comes back', () => {
    let before = stepAt(house, 1, -0.1);
    for (let way = 0; way < lap * 2; way += 0.1) {
      const { x, z } = stepAt(house, 1, way);
      const outside = Math.max(
        house.x - x,
        x - house.x - house.width,
        house.z - z,
        z - house.z - house.depth,
      );
      expect(outside).toBeCloseTo(1, 6);
      expect(Math.hypot(x - before.x, z - before.z)).toBeLessThan(0.1 + 1e-6);
      before = { ...before, x, z };
    }
    expect(stepAt(house, 1, lap + 3).x).toBeCloseTo(stepAt(house, 1, 3).x, 6);
  });

  it('looks where it goes', () => {
    for (let way = 0.5; way < lap; way += 0.7) {
      const here = stepAt(house, 1, way);
      const next = stepAt(house, 1, way + 0.01);
      if (next.ahead === here.ahead) {
        expect(next.x - here.x).toBeCloseTo(0.01 * Math.sin(here.ahead), 6);
        expect(next.z - here.z).toBeCloseTo(0.01 * Math.cos(here.ahead), 6);
      }
    }
  });
});
