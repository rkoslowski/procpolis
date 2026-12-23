import type { FactStore } from './facts';

// The zones of firewalld, as the sensor asks it over the system bus (ADR 0030). Pure TypeScript.

export const FIREWALL = 'firewall';

interface Opening {
  from: number;
  to: number;
  protocol: string;
}

/** "22/tcp, 1025-65535/udp" as ranges; whatever doesn't read as a port is left out. */
export function openingsOf(text: string): Opening[] {
  return text.split(', ').flatMap((rule) => {
    const match = /^(\d+)(?:-(\d+))?\/(\w+)$/.exec(rule);
    if (match === null) {
      return [];
    }
    const from = Number(match[1]);
    return [
      { from, to: match[2] === undefined ? from : Number(match[2]), protocol: match[3] ?? '' },
    ];
  });
}

/** A zone that lets everything in, whatever its list says. */
const isOpen = (store: FactStore, zone: string): boolean =>
  store.text(FIREWALL, zone, 'target') === 'ACCEPT';

/** Why nothing is known about the rules of the firewall, or null if they are known. */
export function whyUnknown(store: FactStore): string | null {
  const zones = store.items(FIREWALL);
  if (zones.length === 0) {
    return 'firewalld doesn’t run';
  }
  return zones.some((zone) => store.text(FIREWALL, zone, 'rules') === 'hidden')
    ? 'firewalld shows its rules only to an administrator'
    : null;
}

/**
 * The zones that let others in to this port, or null if the rules aren't known. shortcut: any zone in use counts, not only the zone of the interface a packet comes in
 * on; precise once a door knows its interface, which a socket on every address doesn't have.
 */
export function zonesLettingIn(store: FactStore, tcp: boolean, port: number): string[] | null {
  if (whyUnknown(store) !== null) {
    return null;
  }
  const zones = store.items(FIREWALL);
  const protocol = tcp ? 'tcp' : 'udp';
  return zones.filter(
    (zone) =>
      isOpen(store, zone) ||
      openingsOf(store.text(FIREWALL, zone, 'lets in') ?? '').some(
        (opening) => opening.protocol === protocol && port >= opening.from && port <= opening.to,
      ),
  );
}

/** How many ports a zone lets in, all protocols together. */
export function portsLetIn(store: FactStore, zone: string): number {
  return openingsOf(store.text(FIREWALL, zone, 'lets in') ?? '').reduce(
    (sum, { from, to }) => sum + to - from + 1,
    0,
  );
}

/** A wide zone: everything, or more than a thousand ports. */
export const isWide = (store: FactStore, zone: string): boolean =>
  isOpen(store, zone) || portsLetIn(store, zone) > 1000;

/** One sentence about a zone, for the reader who has never heard of zones. */
export function describeZone(store: FactStore, zone: string): string {
  if (store.text(FIREWALL, zone, 'rules') === 'hidden') {
    return 'A zone of the firewall: its rules for some of the networks. This system shows them only to an administrator, as server editions do.';
  }
  const interfaces = store.text(FIREWALL, zone, 'interfaces') ?? '';
  const where =
    store.text(FIREWALL, zone, 'default') === 'yes'
      ? 'every interface that is in no other zone'
      : interfaces === ''
        ? 'the addresses in its sources'
        : interfaces;
  const target = store.text(FIREWALL, zone, 'target') ?? '';
  const rest =
    target === 'ACCEPT'
      ? 'It lets everything in.'
      : target === 'DROP'
        ? 'Whatever it doesn’t list is dropped without an answer.'
        : 'Whatever it doesn’t list is refused.';
  const wide = !isOpen(store, zone) && portsLetIn(store, zone) > 1000;
  return `A zone of the firewall: the rules for packets that arrive on ${where}. ${rest}${
    wide
      ? ` It lets in ${String(portsLetIn(store, zone))} ports, so a program that listens on one of them can be reached from the network.`
      : ''
  }`;
}
