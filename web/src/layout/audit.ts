import type { Refusal } from '../store/denials';
import {
  building,
  clamp,
  logarithmic,
  perSecond,
  type Building,
  type Desk,
  type Section,
} from './quarter';

// For the Reichstag: the kernel's audit log, and what SELinux refused (ADR 0027).
// Pure TypeScript, no DOM and no Three.js.

/** As many records of one type as make a building as high as it gets. */
const MOST_RECORDS = 100_000;
const MOST_REFUSALS = 1000;

const times = (count: number): string =>
  count === 1 ? 'once' : `${count.toLocaleString('en')} times`;

function office(desk: Desk): Building[] {
  const watched = desk.store.number('audit', '', 'watched');
  if (watched === null) {
    return []; // an old recording
  }
  return [
    building({
      id: 'audit/',
      name: watched === 1 ? 'The kernel copies its log' : 'Nobody reads the log',
      height: 0.3,
      shade: watched === 1 ? 'info' : 'quiet',
      summary: watched === 1 ? 'every denial is seen' : 'denials are not seen',
      about:
        watched === 1
          ? 'The kernel sends the collector a copy of every audit record: SELinux denials, logins, changes of rules. The audit daemon, if there is one, still gets them too.'
          : 'The collector may not read the audit log, so the city doesn’t see what SELinux refuses. `just sensor-up` changes that.',
      facts: desk.take('audit', ''),
    }),
  ];
}

const record = (desk: Desk, type: string): Building => {
  const count = desk.number('audit', type, 'records');
  return building({
    id: `audit/${type}`,
    name: type,
    height: 0.04 + 0.6 * logarithmic(count, MOST_RECORDS),
    summary: `${count.toLocaleString('en')} since the start, ${perSecond(desk.store.rate('audit', type, 'records'))}`,
    about: 'A type of record in the audit log, and how many the collector has seen.',
    facts: desk.take('audit', type),
  });
};

/** For so many seconds, a refusal is news. */
const NEWS = 60;

const refusal = (
  { source, target, targetClass, permissions, count, last, at }: Refusal,
  now: number,
): Building =>
  building({
    id: `refusals/${source}/${target}/${targetClass}`,
    name: `${source || '?'} → ${target || '?'}`,
    height: 0.04 + 0.96 * logarithmic(count, MOST_REFUSALS),
    pace: !last.permissive && now - at < NEWS ? 1 : 0,
    // Only noted is a hint; really refused is what broke something.
    shade: last.permissive ? 'info' : 0.5 + 0.5 * clamp(count / MOST_REFUSALS),
    summary: `${last.permissive ? 'noted' : 'refused'} ${times(count)}: ${[...permissions].join(' ')} on ${targetClass}`,
    about:
      `${last.fromProgram ? 'A program that enforces SELinux itself, such as the message bus,' : 'SELinux in the kernel'} ` +
      `${last.permissive ? 'would have refused' : 'refused'} ${last.source} to ${[...permissions].join(', ')} ${last.target}, a ${targetClass}. ` +
      `Last by ${last.command === '' ? 'process' : `“${last.command}”, process`} ${String(last.pid)}` +
      `${last.name === '' ? '' : `, on “${last.name}”`}.` +
      (last.permissive
        ? ' Its domain is permissive: the policy only notes what it would refuse.'
        : ''),
    facts: [],
    people: last.process === 0 ? [] : [last.process],
  });

/** The visitor pavilion: who checks every request, and what SELinux refused. By name, so that they keep their places. */
export function pavilion(
  guards: readonly Building[],
  refusals: readonly Refusal[],
  now: number,
): Section {
  const refused = refusals.filter(({ last }) => !last.permissive);
  return {
    name: 'Visitor pavilion',
    about:
      'Every request to the kernel passes its security modules, one after the other, and each of them can refuse it. The edge of the roof flashes red for a minute when SELinux refuses something. Below are the modules in their order, then what SELinux refused since you opened the city: who asked (the type of its domain) and for what (the type of the thing).',
    summary: `${String(guards.length)} security modules, ${refused.length === 0 ? 'nothing refused' : refused.length === 1 ? '1 thing refused' : `${refused.length.toLocaleString('en')} things refused`}`,
    buildings: [
      ...guards,
      ...refusals.map((one) => refusal(one, now)).sort((a, b) => (a.id < b.id ? -1 : 1)),
    ],
  };
}

export function auditOffice(desk: Desk): Section {
  const records = desk.store
    .items('audit')
    .filter((item) => item !== '')
    .sort()
    .map((type) => record(desk, type));
  return {
    name: 'Audit log',
    about: 'The kernel’s audit log: what it records, by type.',
    buildings: [...office(desk), ...records],
  };
}
