import { describe, expect, it } from 'vitest';

import { CALL_SECONDS, Calls, MOST_CALLS } from './calls';

describe('the lights from the kernel', () => {
  it('sends one at a time to the same program', () => {
    const calls = new Calls();
    expect(calls.add(7, 10)).not.toBeNull();
    expect(calls.add(7, 10.5)).toBeNull();
    expect(calls.add(8, 10.5)).not.toBeNull();
    expect(calls.add(7, 10 + CALL_SECONDS)).not.toBeNull();
  });

  it('never has more than fit, however much a build starts', () => {
    const calls = new Calls();
    const slots = Array.from({ length: 500 }, (_, row) => calls.add(row, 10));
    const used = slots.filter((slot) => slot !== null);
    expect(new Set(used).size).toBe(MOST_CALLS);
    expect(used).toHaveLength(MOST_CALLS);
    expect(calls.isBusy(10.1)).toBe(true);
    expect(calls.isBusy(10 + CALL_SECONDS)).toBe(false);
    expect(calls.add(1000, 11)).not.toBeNull();
  });

  it('forgets them when the city starts over', () => {
    const calls = new Calls();
    calls.add(7, 10);
    calls.clear();
    expect(calls.isBusy(10)).toBe(false);
    expect(calls.add(7, 10)).not.toBeNull();
  });
});
