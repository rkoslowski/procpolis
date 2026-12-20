import { describe, expect, it } from 'vitest';

import { FactStore } from './facts';
import { facts } from './testing';
import {
  describeLock,
  describeUnitState,
  lockLevel,
  lockOf,
  serviceOf,
  unitMark,
  unitOfPath,
  unitOfPort,
} from './units';

describe('unit states', () => {
  it('marks failed units red and changing ones blue', () => {
    expect(unitMark({ active: 'failed', sub: 'failed', job: '' })).toBe('weak');
    expect(unitMark({ active: 'active', sub: 'running', job: 'restart' })).toBe('info');
    expect(unitMark({ active: 'activating', sub: 'start', job: '' })).toBe('info');
    expect(unitMark({ active: 'active', sub: 'running', job: '' })).toBeNull();
  });

  it('says in words what a state means', () => {
    expect(describeUnitState({ active: 'active', sub: 'running', job: 'try-restart' })).toBe(
      'systemd is about to try restart it.',
    );
    expect(describeUnitState({ active: 'active', sub: 'exited', job: '' })).toContain('ended');
    expect(describeUnitState({ active: 'active', sub: 'listening', job: '' })).toBe(
      'It is active (listening).',
    );
  });
});

describe('how a service is locked in', () => {
  const store = new FactStore();
  store.apply([
    facts('units', {
      'web.service': { 'runs as': 'web', protected: 'a, b, c', unprotected: 'd' },
      'open.service': { 'runs as': 'root', unprotected: 'a, b, c, d' },
    }),
  ]);

  it('finds the service of a control group, the deepest one', () => {
    expect(serviceOf('/system.slice/web.service')).toBe('web.service');
    expect(serviceOf('/user.slice/user@1000.service/app.slice/x.service/sub')).toBe('x.service');
    expect(serviceOf('/user.slice/user-1000.slice/session-2.scope')).toBeNull();
  });

  it('sorts services by the share of protections that are on', () => {
    expect(lockLevel(lockOf(store, '/system.slice/web.service'))).toBe(0);
    expect(lockLevel(lockOf(store, '/system.slice/open.service'))).toBe(2);
    expect(lockLevel(lockOf(store, '/system.slice/unknown.service'))).toBe(3);
  });

  it('names the protections that are off, when they are few', () => {
    const lock = lockOf(store, '/system.slice/web.service');
    expect(lock === null ? '' : describeLock(lock)).toBe(
      'systemd locks in its service web.service with 3 of 4 protections; not: d.',
    );
  });
});

describe('sockets that systemd holds', () => {
  const store = new FactStore();
  store.apply([
    facts('units', {
      'sshd.socket': { 'listens on': 'Stream [::]:22' },
      'dns.socket': { 'listens on': 'Datagram 127.0.0.1:53; Stream 127.0.0.1:53' },
      'cups.socket': { 'listens on': 'Stream /run/cups/cups.sock' },
      'plain.service': { state: 'active' },
    }),
  ]);

  it('finds a socket unit by port and protocol', () => {
    expect(unitOfPort(store, true, 22)).toBe('sshd.socket');
    expect(unitOfPort(store, false, 22)).toBeNull();
    expect(unitOfPort(store, false, 53)).toBe('dns.socket');
    expect(unitOfPort(store, true, 2)).toBeNull(); // ":22" ends in "2", but not in ":2"
  });

  it('finds a socket unit by path', () => {
    expect(unitOfPath(store, '/run/cups/cups.sock')).toBe('cups.socket');
    expect(unitOfPath(store, '/run/cups')).toBeNull();
  });
});
