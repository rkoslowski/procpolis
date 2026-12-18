import { formatSize } from '../ui/format';
import { channelSections, type Channels } from './channels';
import {
  building,
  clamp,
  logarithmic,
  type Building,
  type Desk,
  type Quarter,
  type Shade,
} from './quarter';

// The network (ADR 0024): every interface is a gate of the city. Addresses, routes, rules and neighbors
// stand behind them. Plain blocks until all data is there (ADR 0023). Pure TypeScript, no DOM and
// no Three.js.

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

const traffic = (received: number | null, sent: number | null): string =>
  received === null || sent === null
    ? ''
    : `in ${formatSize(received)}/s, out ${formatSize(sent)}/s`;

function interfaces(desk: Desk): { gates: Building[]; total: number } {
  const { store } = desk;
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
    return building({
      id: `interfaces/${item}`,
      name: item,
      height: 0.08 + 0.92 * logarithmic(both, BUSY),
      shade,
      summary: [isUp ? traffic(received, sent) : state, errors > 0 ? 'errors' : '']
        .filter((part) => part !== '')
        .join(', '),
      about: `${ABOUT_KIND[kind] ?? `An interface of the kind “${kind}”.`} The taller, the more traffic.`,
      facts: desk.take('interfaces', item),
    });
  });
  return { gates, total };
}

/** One plain block for each item of a group. */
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
  const addresses = blocks(
    desk,
    'addresses',
    'An address of this computer. Others reach it there, and it sends from there.',
    (item) => ({
      height: text('addresses', item, 'scope') === 'global' ? 0.3 : 0.15,
      summary: `on ${text('addresses', item, 'interface')}`,
    }),
  );
  const routes = blocks(
    desk,
    'routes',
    'Which way packets for these addresses take. The longest matching prefix wins; “default” matches everything.',
    (item) => {
      const gateway = text('routes', item, 'gateway');
      return {
        height: item.includes('default') ? 0.35 : 0.2,
        shade: item.includes('default') ? 'info' : 'plain',
        summary: gateway === '' ? 'directly' : `via ${gateway}`,
      };
    },
  );
  const rules = blocks(
    desk,
    'routing rules',
    'Which table of routes decides, tried in the order of their priority. Most computers have only the three standard ones.',
    (item) => ({ summary: text('routing rules', item, 'action') }),
  );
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
  return {
    name: 'City gates',
    about:
      'The network: interfaces, the addresses of this computer, where packets go, and who is near.',
    summary: gates.length === 0 ? '' : `${formatSize(total)}/s`,
    sections: [
      { name: 'Interfaces', buildings: gates, weight: Math.max(gates.length, 3) },
      { name: 'Addresses', buildings: addresses },
      { name: 'Routes', buildings: routes },
      { name: 'Routing rules', buildings: rules },
      { name: 'Neighbors', buildings: neighbors },
      ...(channels === undefined ? [] : channelSections(channels)),
    ],
  };
}
