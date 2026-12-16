import { describe, expect, it } from 'vitest';

import { capabilityNames } from './capabilities';

describe('capabilityNames', () => {
  it('names each bit, also above 32', () => {
    expect(capabilityNames(0n)).toEqual([]);
    expect(capabilityNames((1n << 13n) | 1n)).toEqual(['cap_chown', 'cap_net_raw']);
    expect(capabilityNames(1n << 39n)).toEqual(['cap_bpf']);
    expect(capabilityNames(1n << 40n)).toEqual(['cap_checkpoint_restore']);
  });

  it('shows capabilities from a newer kernel by number', () => {
    expect(capabilityNames(1n << 63n)).toEqual(['cap_63']);
  });
});
