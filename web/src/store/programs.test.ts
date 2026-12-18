import { describe, expect, it } from 'vitest';

import { exitCodeOf, ProgramStore, signalOf, type Pulses } from './programs';

const CC = 7;
const start = (program: number, path = '', parent = 0) => ({ program, path, parent });
const exit = (program: number, status: number, path = '') => ({
  program,
  path,
  process: 0,
  status,
  lasted: 1.5,
});
const pulses = (values: Partial<Pulses>): Pulses => ({
  starts: [],
  exits: [],
  lost: 0,
  denials: [],
  ...values,
});

describe('ProgramStore', () => {
  it('counts starts and ends for each program, by its file or else by its path', () => {
    const programs = new ProgramStore();
    programs.apply(
      pulses({ starts: [start(CC, '', 3), start(CC, '', 4), start(0, './conftest')], lost: 2 }),
      10,
    );
    programs.apply(
      pulses({ exits: [exit(CC, 0), exit(CC, 1 << 8), exit(0, 11, './conftest')] }),
      11,
    );
    expect(programs.get(CC)).toMatchObject({ starts: 2, ends: 2, failures: 1, lastParent: 4 });
    expect(programs.get('./conftest')).toMatchObject({ starts: 1, ends: 1, failures: 1 });
    expect(exitCodeOf(programs.get(CC)?.lastExit?.status ?? 0)).toBe(1);
    expect(signalOf(programs.get('./conftest')?.lastExit?.status ?? 0)).toBe(11);
    expect(programs.starts).toBe(3);
    expect(programs.lost).toBe(2);
    programs.clear();
    expect(programs.get(CC)).toBeUndefined();
    expect(programs.starts).toBe(0);
  });

  it('knows who was busy in the last minute', () => {
    const programs = new ProgramStore();
    programs.apply(pulses({ starts: [start(1), start(1), start(1)] }), 0.5);
    programs.apply(pulses({ starts: [start(2), start(2)], exits: [exit(3, 9)] }), 30);
    const busy = (now: number) =>
      programs
        .busiest(now, 10)
        .map(({ program, starts, failures }) => [program.key, starts, failures]);
    expect(busy(31)).toEqual([
      [1, 3, 0],
      [2, 2, 0],
      [3, 0, 1],
    ]);
    expect(busy(60)).toEqual([
      [2, 2, 0],
      [3, 0, 1],
    ]);
    expect(busy(90)).toEqual([]);
    expect(programs.busiest(31, 1)).toHaveLength(1);
    expect(programs.get(1)?.starts).toBe(3); // still counted since the page was opened
    programs.apply(pulses({ starts: [start(1)] }), 100);
    expect(programs.get(1)?.recent).toHaveLength(1); // what is older than a minute is dropped
  });

  it('forgets those that nobody has started for longest, before there are too many', () => {
    const programs = new ProgramStore();
    programs.apply(pulses({ starts: [start(CC), start(0, 'old')] }), 0);
    for (let i = 0; i < 4999; i++) {
      programs.apply(pulses({ starts: [start(0, `./a${String(i)}`), start(CC)] }), 1);
    }
    expect(programs.get(CC)?.starts).toBe(5000);
    expect(programs.get('old')).toBeUndefined();
    expect(programs.get('./a4998')?.starts).toBe(1);
  });
});
