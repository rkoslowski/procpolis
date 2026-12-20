import { describe, expect, it } from 'vitest';

import { FactStore } from './facts';
import {
  complaintsMark,
  complaintsOf,
  crashOf,
  describeComplaints,
  describeCrash,
  summarizeComplaints,
} from './journal';
import { facts } from './testing';

describe('the journal', () => {
  const store = new FactStore();
  store.apply([
    facts('journal', {
      'web.service': { errors: 2, warnings: 1, 'last message': 'failed to bind' },
      'quiet.service': { errors: 0, warnings: 3 },
    }),
    facts('crashes', { '/usr/bin/editor': { times: 1, signal: 'SIGSEGV' } }),
  ]);

  it('marks red only what wrote errors', () => {
    expect(complaintsMark(complaintsOf(store, 'web.service'))).toBe('weak');
    expect(complaintsMark(complaintsOf(store, 'quiet.service'))).toBeNull();
    expect(complaintsOf(store, 'other.service')).toBeNull();
  });

  it('counts in words', () => {
    expect(summarizeComplaints(complaintsOf(store, 'web.service'))).toBe('2 errors, 1 warning');
    expect(summarizeComplaints(complaintsOf(store, 'quiet.service'))).toBe('3 warnings');
    expect(describeComplaints(null)).toEqual([]);
  });

  it('tells how a program crashed', () => {
    const crash = crashOf(store, '/usr/bin/editor');
    expect(crash).toEqual({ times: 1, signal: 'SIGSEGV' });
    expect(crash === null ? '' : describeCrash(crash)).toContain(
      'crashed once since the computer started, the last time with SIGSEGV',
    );
    expect(crashOf(store, '/usr/bin/other')).toBeNull();
  });
});
