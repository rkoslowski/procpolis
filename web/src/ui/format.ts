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
