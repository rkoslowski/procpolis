import { FactUnit } from '../protocol/generated/procpolis/proto/fact-unit.js';
import { displayName } from '../sanitize/name';
import type { Fact } from '../store/facts';

/** Texts of facts can be long, such as the command line of the kernel. */
const MAX_TEXT = 1000;

export function formatSize(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit] ?? ''}`;
}

/** How full a filesystem is, with the same percentage as df. Null if it has no size. */
export function formatUsage(total: number, free: number, available: number): string | null {
  if (total <= 0) {
    return null;
  }
  // Of what users can fill: the part that is reserved for root counts as neither used nor free.
  const used = total - free;
  const percent = Math.ceil((used / Math.max(used + available, 1)) * 100);
  return `${formatSize(available)} free of ${formatSize(total)} (${String(percent)}% used)`;
}

export function formatCount(count: number): string {
  return count.toLocaleString('en');
}

export const formatPeople = (count: number): string =>
  count === 1 ? '1 process' : `${formatCount(count)} processes`;

/** Local time as "2026-12-15 21:04:33". */
export function formatTime(milliseconds: number): string {
  const date = new Date(milliseconds);
  // A broken stream can carry any number, and toISOString() throws for an impossible date.
  if (Number.isNaN(date.getTime())) {
    return 'unknown';
  }
  // Swedish writes dates in the ISO order.
  return date.toLocaleString('sv');
}

/** A length of time with its two largest units, such as "3 d 4 h". */
export function formatDuration(seconds: number): string {
  if (seconds < 60) {
    return `${seconds.toLocaleString('en', { maximumFractionDigits: 1 })} s`;
  }
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) {
    return `${formatCount(days)} d ${String(hours % 24)} h`;
  }
  return hours > 0
    ? `${String(hours)} h ${String(minutes % 60)} min`
    : `${String(minutes)} min ${String(Math.floor(seconds % 60))} s`;
}

const decimals = (value: number, most: number): string =>
  value.toLocaleString('en', { maximumFractionDigits: most });

const SYMBOLS: Readonly<Partial<Record<FactUnit, string>>> = {
  [FactUnit.Percent]: '%',
  [FactUnit.Celsius]: ' °C',
  [FactUnit.Rpm]: ' turns per minute',
  [FactUnit.Volts]: ' V',
  [FactUnit.Amperes]: ' A',
  [FactUnit.Watts]: ' W',
  [FactUnit.WattHours]: ' Wh',
};

function formatQuantity(value: number, unit: FactUnit): string {
  switch (unit) {
    case FactUnit.Bytes:
      return formatSize(value);
    case FactUnit.Seconds:
      return formatDuration(value);
    case FactUnit.Hertz:
      return value >= 1e9 ? `${decimals(value / 1e9, 2)} GHz` : `${decimals(value / 1e6, 0)} MHz`;
    case FactUnit.UnixTime:
      return formatTime(value * 1000);
    default:
      return decimals(value, 2) + (SYMBOLS[unit] ?? '');
  }
}

/** A fact with its unit. A counter also needs its rate, or null while that isn't known yet. */
export function formatFact(fact: Fact, rate: number | null): string {
  const { value, unit, counter } = fact;
  if (typeof value === 'string') {
    return displayName(value, MAX_TEXT);
  }
  const quantity = formatQuantity(value, unit);
  if (!counter) {
    return quantity;
  }
  if (rate === null) {
    return unit === FactUnit.Joules ? '…' : `${quantity} in total`;
  }
  if (unit === FactUnit.Joules) {
    return `${decimals(rate, 1)} W`; // the meter starts again after an hour or so: no total
  }
  // Seconds per second are a share of the time.
  const speed =
    unit === FactUnit.Seconds
      ? `${decimals(rate * 100, 1)}% of the time`
      : unit === FactUnit.Bytes
        ? `${formatSize(rate)} per second`
        : `${decimals(rate, rate < 10 ? 1 : 0)} per second`;
  return `${speed} (${quantity} in total)`;
}
