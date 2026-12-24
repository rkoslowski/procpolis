import { describeZone, FIREWALL, isWide, portsLetIn, whyUnknown } from '../store/firewall';
import { formatSize } from '../ui/format';
import { channelSections, OPENINGS, type Channels } from './channels';
import {
  building,
  type GroupedFact,
  clamp,
  logarithmic,
  type Building,
  type Desk,
  type Quarter,
  type Shade,
} from './quarter';

// The network (ADR 0024): every interface is a gate of the city, with its addresses and routes as facts (ADR 0028) and
// links to the devices nearby. Pure TypeScript, no DOM and no Three.js.

/** Traffic that makes a gate as tall as it gets: 100 MB/s. */
const BUSY = 1e8;

const ABOUT_KIND: Readonly<Record<string, string>> = {
  loopback: 'The way of the computer to itself. What is sent here never leaves it.',
  wired: 'A network card with a cable.',
  'Wi-Fi': 'A network card for radio.',
  virtual: 'An interface that only software makes, for example for a VPN.',
  bridge: 'Joins several interfaces into one network, for example for containers.',
  veth: 'One end of a virtual cable, whose other end is usually in a container.',
  tun: 'An interface whose packets go to a program, usually a VPN.',
  wireguard: 'A VPN in the kernel.',
};

/** What people call them, instead of "wlp2s0". */
const LABELS: Readonly<Record<string, string>> = {
  loopback: 'Loopback',
  wired: 'Cable',
  'Wi-Fi': 'Wi-Fi',
  tun: 'VPN',
  wireguard: 'VPN',
  bridge: 'Bridge',
  veth: 'Container',
};

const traffic = (received: number | null, sent: number | null): string =>
  received === null || sent === null
    ? ''
    : `in ${formatSize(received)}/s, out ${formatSize(sent)}/s`;

/**
 * Addresses, routes and rules as one fact each, by the gate they belong to. Rules, and routes
 * without an interface, belong to the main gate: the one with the default route.
 */
function gateFacts(desk: Desk): { byGate: Map<string, GroupedFact[]>; main: string | null } {
  const { store } = desk;
  const text = (group: string, item: string, key: string): string =>
    store.text(group, item, key) ?? '';
  const byGate = new Map<string, GroupedFact[]>();
  const add = (gate: string, fact: GroupedFact) =>
    byGate.set(gate, [...(byGate.get(gate) ?? []), fact]);
  // One line that says it all, instead of the item's own facts.
  const line = (group: string, item: string, key: string, value: string): GroupedFact | null => {
    const [first] = desk.take(group, item);
    return first === undefined ? null : { ...first, key, value, counter: false };
  };
  for (const item of store.items('addresses')) {
    const scope = text('addresses', item, 'scope');
    const fact = line('addresses', item, 'address', scope === '' ? item : `${item}, ${scope}`);
    if (fact !== null) {
      add(text('addresses', item, 'interface'), fact);
    }
  }
  const main =
    store
      .items('routes')
      .filter((item) => item.includes('default'))
      .map((item) => text('routes', item, 'interface'))
      .find((gate) => gate !== '') ?? null;
  const orphans: GroupedFact[] = [];
  for (const item of store.items('routes')) {
    const gate = text('routes', item, 'interface');
    const gateway = text('routes', item, 'gateway');
    const fact = line('routes', item, 'route', gateway === '' ? item : `${item}, via ${gateway}`);
    if (fact !== null && gate === '') {
      orphans.push(fact);
    } else if (fact !== null) {
      add(gate, fact);
    }
  }
  for (const item of store.items('routing rules')) {
    const fact = line(
      'routing rules',
      item,
      'rule',
      `${item}: ${text('routing rules', item, 'action')}`,
    );
    if (fact !== null) {
      orphans.push(fact);
    }
  }
  const home = main ?? store.items('interfaces')[0] ?? null;
  if (home !== null) {
    orphans.forEach((fact) => add(home, fact));
  }
  return { byGate, main };
}

const WIFI = 'Wi-Fi';
/** From here on, a radio signal is good, usable, or likely to break off. In dBm. */
const STRONG = -60;
const FAINT = -80;

/** The radio network behind a gate, if it has one. */
function describeWifi(desk: Desk, item: string): { summary: string; about: string } {
  const network = desk.store.text(WIFI, item, 'network');
  const signal = desk.store.number(WIFI, item, 'signal in dBm');
  if (network === null) {
    return { summary: '', about: '' };
  }
  const strength =
    signal === null ? '' : signal >= STRONG ? 'strong' : signal >= FAINT ? 'fair' : 'faint';
  return {
    summary: strength === '' ? `“${network}”` : `“${network}”, ${strength} signal`,
    about:
      ' The signal is in dBm: 0 would be a thousandth of a watt, and every 10 less is a tenth of it. -50 is strong, below -80 the connection breaks off.',
  };
}

function interfaces(desk: Desk): { gates: Building[]; total: number } {
  const { store } = desk;
  const { byGate, main } = gateFacts(desk);
  let total = 0;
  const gates = store.items('interfaces').map((item) => {
    const kind = store.text('interfaces', item, 'kind') ?? 'virtual';
    const state = store.text('interfaces', item, 'state') ?? 'unknown';
    const received = store.rate('interfaces', item, 'received');
    const sent = store.rate('interfaces', item, 'sent');
    const errors = store.rate('interfaces', item, 'errors') ?? 0;
    const both = (received ?? 0) + (sent ?? 0);
    total += kind === 'loopback' ? 0 : both;
    // "unknown": the driver doesn't say, as for the loopback and VPNs. A switched-off one is "down".
    const isUp = state === 'up' || state === 'unknown';
    const shade: Shade = errors > 0 ? 'weak' : isUp ? 'good' : 'quiet';
    const isMain = item === main;
    const wifi = describeWifi(desk, item);
    const isFiltered = store.text('interfaces', item, 'eBPF packet filter (XDP)') !== null;
    return building({
      id: `interfaces/${item}`,
      name: item,
      label: LABELS[kind] ?? item,
      height: 0.08 + 0.92 * logarithmic(both, BUSY),
      shade,
      summary: [
        isMain ? 'main gate' : '',
        wifi.summary,
        isUp ? traffic(received, sent) : state,
        errors > 0 ? 'errors' : '',
      ]
        .filter((part) => part !== '')
        .join(', '),
      about:
        `${ABOUT_KIND[kind] ?? `An interface of the kind “${kind}”.`} The more traffic, the more of its passages are lit.` +
        (isMain
          ? ' The main gate: packets for everywhere else leave here (the default route).'
          : '') +
        (isFiltered
          ? ' An eBPF program looks at every packet here before the rest of the kernel does (XDP), and can drop it or send it elsewhere.'
          : '') +
        wifi.about,
      facts: [
        ...desk.take('interfaces', item),
        ...desk.take(WIFI, item),
        ...(byGate.get(item) ?? []),
      ],
      links: store
        .items('neighbors')
        .filter((near) => (store.text('neighbors', near, 'interface') ?? main) === item)
        .map((near) => `neighbors/${near}`),
    });
  });
  return { gates, total };
}

/** One building for each item of a group. */
function blocks(
  desk: Desk,
  group: string,
  about: string,
  look: (item: string) => { height?: number; shade?: Shade; summary: string },
): Building[] {
  return desk.store.items(group).map((item) => {
    const { height = 0.2, shade = 'plain', summary } = look(item);
    return building({
      id: `${group}/${item}`,
      name: item,
      height: clamp(height),
      shade,
      summary,
      about,
      facts: desk.take(group, item),
    });
  });
}

const NEIGHBOR_SHADES: Readonly<Record<string, Shade>> = {
  reachable: 'good',
  permanent: 'good',
  failed: 'weak',
  incomplete: 'weak',
};

export function cityGates(desk: Desk, channels?: Channels): Quarter {
  const { store } = desk;
  const text = (group: string, item: string, key: string): string =>
    store.text(group, item, key) ?? '';
  const { gates, total } = interfaces(desk);
  const neighbors = blocks(
    desk,
    'neighbors',
    'A computer on the same network that this one has talked to lately, with the hardware address that reaches it.',
    (item) => {
      const state = text('neighbors', item, 'state');
      const isRouter = text('neighbors', item, 'router') === 'yes';
      return {
        height: isRouter ? 0.35 : 0.2,
        shade: NEIGHBOR_SHADES[state] ?? 'quiet',
        summary: isRouter ? `${state}, a router` : state,
      };
    },
  );
  const zones = store.items(FIREWALL).map((zone) =>
    building({
      id: `${FIREWALL}/${zone}`,
      name: `Zone ${zone}`,
      height: 0.15 + 0.5 * logarithmic(portsLetIn(store, zone), 65536),
      shade: isWide(store, zone) ? 'weak' : 'good',
      summary: [
        text(FIREWALL, zone, 'default') === 'yes' ? 'the default' : '',
        text(FIREWALL, zone, 'interfaces'),
      ]
        .filter((part) => part !== '')
        .join(', '),
      about: describeZone(store, zone),
      facts: desk.take(FIREWALL, zone),
    }),
  );
  const unknown = whyUnknown(store);
  const sections = channels === undefined ? [] : channelSections(channels, desk);
  const openings = sections.find(({ name }) => name === OPENINGS)?.buildings ?? [];
  const reachable = `${openings.length === 1 ? '1 program' : `${String(openings.length)} programs`} can be reached from outside`;
  return {
    name: 'City gates',
    about:
      'The network: the ways out of this computer, who is on them, and who can come in from outside.',
    summary: [
      gates.length === 0 ? '' : `${formatSize(total)}/s`,
      openings.length === 0 ? '' : reachable,
    ]
      .filter((part) => part !== '')
      .join(', '),
    sections: [
      { name: 'Interfaces', buildings: gates },
      ...sections.filter(({ name }) => name !== OPENINGS),
      {
        name: OPENINGS,
        label: openings.length === 0 ? 'Nobody gets in from outside' : reachable,
        about:
          unknown !== null
            ? `A painted wall like the East Side Gallery. Each gap with a red light is a program that waits for others on every network. Whether a firewall keeps them out isn’t known, because ${unknown}.`
            : 'A painted wall like the East Side Gallery. It is closed where the firewall (firewalld) keeps others out. Each gap with a red light is a program that can be reached from outside. The zones say for each network what is let in.',
        buildings: [...openings, ...zones],
      },
      { name: 'Neighbors', buildings: neighbors },
    ],
  };
}
