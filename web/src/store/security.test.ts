import { describe, expect, it } from 'vitest';

import {
  checkModule,
  checkOption,
  checkSetting,
  checkVulnerability,
  taintReasons,
} from './security';

const mark = (name: string, value: number | string) => checkSetting(name, value)?.mark;

describe('checkSetting', () => {
  it('tells strong from weak values', () => {
    expect(mark('Secure Boot', 'off')).toBe('weak');
    expect(mark('Secure Boot', 'on')).toBe('good');
    expect(mark('lockdown', 'none')).toBe('weak');
    expect(mark('lockdown', 'integrity')).toBe('good');
    expect(mark('SELinux', 'permissive')).toBe('weak');
    expect(mark('kernel.yama.ptrace_scope', 0)).toBe('weak');
    expect(mark('kernel.yama.ptrace_scope', 2)).toBe('good');
    expect(mark('fs.suid_dumpable', 1)).toBe('weak');
    expect(mark('fs.suid_dumpable', 2)).toBe('good');
    expect(mark('kernel.sysrq', 1)).toBe('weak');
    expect(mark('kernel.sysrq', 438)).toBe('info');
  });

  it('does not judge trade-offs, hidden values and what it does not know', () => {
    expect(mark('user.max_user_namespaces', 0)).toBe('info');
    expect(mark('kernel.modules_disabled', 0)).toBe('info');
    expect(mark('kernel.kexec_load_disabled', 0)).toBe('info'); // kdump needs it
    expect(mark('kernel.dmesg_restrict', 'readable only by root')).toBe('info');
    expect(mark('IMA', 'measures nothing')).toBe('info'); // few desktops give it rules
    expect(mark('IMA', 'measures files')).toBe('good');
    expect(mark('EVM', 'off')).toBe('info');
    expect(checkSetting('kernel.new_thing', 1)).toBeNull();
    expect(checkSetting('constructor', 1)).toBeNull();
  });
});

it('wishes for a value only where one is better', () => {
  expect(checkOption('CFI', 'n')?.mark).toBe('weak');
  expect(checkOption('CFI', 'y')?.mark).toBe('good');
  expect(checkOption('HZ', 1000)?.mark).toBe('info');
  expect(checkOption('toString', 'y')).toBeNull();
});

it('reads the words of the kernel about vulnerabilities', () => {
  expect(checkVulnerability('Not affected').mark).toBe('good');
  expect(checkVulnerability('Mitigation: Enhanced IBRS').mark).toBe('good');
  expect(checkVulnerability('Vulnerable: No microcode').mark).toBe('weak');
  // Protected in one way and open in another.
  expect(checkVulnerability('Mitigation: PTI; SMT vulnerable').mark).toBe('weak');
  expect(checkVulnerability('KVM: Mitigation: VMX disabled').mark).toBe('good');
  expect(checkVulnerability('Unknown: Dependent on hypervisor status').mark).toBe('info');
  expect(checkVulnerability('Unknown: No mitigations').mark).toBe('info');
});

describe('taint', () => {
  it('explains every bit', () => {
    expect(taintReasons(0)).toEqual([]);
    expect(taintReasons(12800)).toEqual([
      'the kernel printed a warning about itself',
      'a module from outside of the kernel was loaded',
      'a module without a valid signature was loaded',
    ]);
    expect(taintReasons(2 ** 40)).toEqual(['a reason that is not known here']);
  });

  it('marks modules without a signature', () => {
    expect(checkModule(null).mark).toBe('good');
    expect(checkModule('O').mark).toBe('info');
    expect(checkModule('OE').mark).toBe('weak');
  });
});
