import type { Rights } from './rights';

/** A running program: what hardly changes (ADR 0017). The texts are untrusted. */
export interface Process {
  readonly id: number;
  /** ID of another process, or 0. */
  readonly parent: number;
  /** ID of the file it runs, or 0 if that isn't in the city. */
  readonly program: number;
  readonly pid: number;
  /** In seconds after the start of the system. */
  readonly started: number;
  /** ProcessFlags bits. */
  readonly flags: number;
  readonly name: string;
  /** The arguments, with a NUL character after each. */
  readonly command: string;
  readonly exe: string;
  readonly cwd: string;
  readonly root: string;
  /** Null for threads of the kernel. */
  readonly rights: Rights | null;
  /** ID of the process that watches it, such as a debugger, or 0. */
  readonly tracer: number;
  /** The path of its control group. Untrusted text, like the others. */
  readonly cgroup: string;
}

/** What a process uses. The times are sums since it started, in seconds. */
export interface Usage {
  readonly user: number;
  readonly system: number;
  /** In bytes. */
  readonly memory: number;
  readonly threads: number;
  /** A letter: see stateName() in ui/process.ts. */
  readonly state: string;
}

/** One look at all processes, with those that changed since the one before. */
export interface UsagePass {
  readonly readNs: bigint;
  readonly entries: readonly (Usage & { readonly id: number })[];
}

const NANOS_PER_SECOND = 1e9;
/** Below this, a process counts as idle. The kernel counts in steps of 10 ms anyway. */
const IDLE = 0.001;

/** Every process. Free of DOM and Three.js, like the other stores. */
export class ProcessStore {
  readonly byId = new Map<number, Process>();
  private readonly usages = new Map<number, Usage>();
  private readonly loads = new Map<number, number>();
  /** How many processes run each file. */
  private readonly running = new Map<number, number>();
  private touched = new Set<number>();
  /** When the last pass was made, or null before the first one. */
  readNs: bigint | null = null;

  clear(): void {
    this.byId.clear();
    this.usages.clear();
    this.loads.clear();
    this.running.clear();
    this.touched.clear();
    this.readNs = null;
  }

  apply(processes: readonly Process[], pass: UsagePass | null, ends: Uint32Array | null): void {
    for (const process of processes) {
      this.count(this.byId.get(process.id)?.program, -1);
      this.count(process.program, 1);
      this.byId.set(process.id, process);
    }
    if (pass !== null) {
      this.applyPass(pass);
    }
    for (const id of ends ?? []) {
      this.count(this.byId.get(id)?.program, -1);
      this.byId.delete(id);
      this.usages.delete(id);
      this.loads.delete(id);
    }
  }

  usage(id: number): Usage | undefined {
    return this.usages.get(id);
  }

  /**
   * How much of one processor a process keeps busy: 1 is all of it, and with several threads it can
   * be more. Null before the second look at it.
   */
  load(id: number): number | null {
    return this.loads.get(id) ?? null;
  }

  childrenOf(id: number): Process[] {
    return [...this.byId.values()].filter(({ parent }) => parent === id);
  }

  /** Whether any process runs this file. */
  isRunning(file: number): boolean {
    return this.running.has(file);
  }

  /** IDs of the files for which isRunning() may have changed since the last call. */
  takeTouchedPrograms(): number[] {
    const files = [...this.touched];
    this.touched = new Set();
    return files;
  }

  private count(file: number | undefined, change: number): void {
    if (file === undefined || file === 0) {
      return;
    }
    const count = (this.running.get(file) ?? 0) + change;
    if (count > 0) {
      this.running.set(file, count);
    } else {
      this.running.delete(file);
    }
    this.touched.add(file);
  }

  private applyPass({ readNs, entries }: UsagePass): void {
    const seconds = this.readNs === null ? 0 : Number(readNs - this.readNs) / NANOS_PER_SECOND;
    const busy = new Map<number, number>();
    for (const { id, ...usage } of entries) {
      const before = this.usages.get(id);
      if (before !== undefined) {
        busy.set(id, usage.user + usage.system - before.user - before.system);
      }
    }
    if (seconds > 0) {
      // Whoever is not in the pass has used nothing. Those that are new have to wait for the next.
      for (const id of this.usages.keys()) {
        const now = Math.max(0, busy.get(id) ?? 0) / seconds;
        // Half of it is what was before: two steps of 10 ms in half a second are a coarse scale.
        const load = (now + (this.loads.get(id) ?? now)) / 2;
        this.loads.set(id, load < IDLE ? 0 : load);
      }
    }
    for (const { id, ...usage } of entries) {
      this.usages.set(id, usage);
    }
    this.readNs = readNs;
  }
}
