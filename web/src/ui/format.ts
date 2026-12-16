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
