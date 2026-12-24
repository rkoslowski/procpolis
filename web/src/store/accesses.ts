// Which process reads or writes which file right now (ADR 0032). Free of DOM and Three.js.

/** A process read or wrote a file. */
export interface FileAccess {
  /** IDs. The process is 0 if it isn't in the city. */
  readonly file: number;
  readonly process: number;
  readonly written: boolean;
}

/** The sensor says once per second that it goes on. So after this time, it has stopped. */
const LASTS_SECONDS = 2.5;

export class AccessStore {
  /** By file, process and direction. The one that was told last is at the end. */
  private readonly recent = new Map<string, FileAccess & { readonly at: number }>();

  clear(): void {
    this.recent.clear();
  }

  /** `now` is in seconds, from any clock that only goes forward. */
  apply(accesses: readonly FileAccess[], now: number): void {
    for (const access of accesses) {
      const key = `${String(access.file)} ${String(access.process)} ${String(access.written)}`;
      this.recent.delete(key);
      this.recent.set(key, { ...access, at: now });
    }
    for (const [key, { at }] of this.recent) {
      if (now - at <= LASTS_SECONDS) {
        break; // all that follow are younger
      }
      this.recent.delete(key);
    }
  }

  /** Who uses this file. */
  ofFile(file: number, now: number): FileAccess[] {
    return this.current(now).filter((access) => access.file === file);
  }

  /** Which files this process uses. */
  ofProcess(process: number, now: number): FileAccess[] {
    return this.current(now).filter((access) => access.process === process);
  }

  private current(now: number): FileAccess[] {
    return [...this.recent.values()].filter(({ at }) => now - at <= LASTS_SECONDS);
  }
}
