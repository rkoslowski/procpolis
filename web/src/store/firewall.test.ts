import { describe, expect, it } from 'vitest';

import { FactStore } from './facts';
import { describeZone, isWide, openingsOf, whyUnknown, zonesLettingIn } from './firewall';
import { facts } from './testing';

describe('the firewall', () => {
  const store = new FactStore();
  store.apply([
    facts('firewall', {
      FedoraWorkstation: {
        default: 'yes',
        target: 'default',
        interfaces: 'wlan0',
        'lets in': '22/tcp, 546/udp, 1025-65535/udp, 1025-65535/tcp',
      },
      trusted: { target: 'ACCEPT', sources: '192.0.2.0/24' },
      narrow: { target: 'DROP', interfaces: 'eth1', 'lets in': '443/tcp' },
    }),
  ]);

  it('reads ports and ranges, and leaves out what isn’t one', () => {
    expect(openingsOf('22/tcp, 1025-65535/udp, ssh, /tcp, 7/')).toEqual([
      { from: 22, to: 22, protocol: 'tcp' },
      { from: 1025, to: 65535, protocol: 'udp' },
    ]);
    expect(openingsOf('')).toEqual([]);
  });

  it('names the zones that let others in to a port', () => {
    expect(zonesLettingIn(store, true, 22)).toEqual(['FedoraWorkstation', 'trusted']);
    expect(zonesLettingIn(store, false, 22)).toEqual(['trusted']); // 22 is open for TCP only
    expect(zonesLettingIn(store, true, 443)).toEqual(['trusted', 'narrow']);
    expect(zonesLettingIn(new FactStore(), true, 22)).toBeNull();
  });

  it('knows nothing if firewalld doesn’t run, or doesn’t tell, and says which', () => {
    expect(whyUnknown(store)).toBeNull();
    expect(whyUnknown(new FactStore())).toBe('firewalld doesn’t run');
    const server = new FactStore();
    server.apply([facts('firewall', { public: { default: 'yes', rules: 'hidden' } })]);
    expect(whyUnknown(server)).toContain('only to an administrator');
    expect(zonesLettingIn(server, true, 22)).toBeNull();
    expect(describeZone(server, 'public')).toContain('only to an administrator');
  });

  it('calls a zone wide that lets in everything or more than a thousand ports', () => {
    expect(isWide(store, 'FedoraWorkstation')).toBe(true);
    expect(isWide(store, 'trusted')).toBe(true);
    expect(isWide(store, 'narrow')).toBe(false);
  });

  it('says in words where a zone applies and what it does with the rest', () => {
    expect(describeZone(store, 'FedoraWorkstation')).toContain(
      'every interface that is in no other zone',
    );
    expect(describeZone(store, 'FedoraWorkstation')).toContain('It lets in 129024 ports');
    expect(describeZone(store, 'trusted')).toContain(
      'the addresses in its sources. It lets everything in.',
    );
    expect(describeZone(store, 'narrow')).toContain('on eth1. Whatever it doesn’t list is dropped');
  });
});
