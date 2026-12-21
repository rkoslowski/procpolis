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
  /** PIDs of those that began its group and its session, whether or not they still run. */
  readonly group: number;
  readonly session: number;
  /** The number of its terminal, or 0. */
  readonly terminal: number;
  /** Those it may run on, like "0-3,8". */
  readonly processors: string;
  /** How the scheduler treats it, as sched(7) numbers it: see describeSchedule() in ui/process.ts. */
  readonly policy: number;
  readonly nice: number;
  readonly realtimePriority: number;
  /** IDs of the files whose code it has loaded, without its program. */
  readonly libraries: readonly number[];
  /** Regions of its memory that it can write and run. */
  readonly writableCode: number;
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

/** What a process has done and has open. Read every few seconds, if it has done anything. */
export interface Activity {
  readonly id: number;
  readonly readNs: bigint;
  /** Bytes from and to disks since it started. Null if the collector may not see that. */
  readonly read: number | null;
  readonly written: number | null;
  /** Of its first thread: how often it gave up its processor, and how often it lost it. */
  readonly yielded: number;
  readonly preempted: number;
  readonly oomScore: number;
  /** Where it ran last. */
  readonly processor: number;
  /** How many it has of each OpenKind. Empty if the collector may not see that. */
  readonly open: readonly number[];
  readonly memory: readonly {
    readonly inode: bigint;
    readonly size: number;
    readonly name: string;
  }[];
  /** With a NUL character after each. Empty if there is only one thread. */
  readonly threadNames: string;
  /** Inodes of the sockets and pipes it has open: see store/sockets.ts. */
  readonly sockets: readonly bigint[];
  readonly pipes: readonly bigint[];
  /** The N of each /dev/input/eventN it has open; the facts "input devices" say what it is. */
  readonly inputs: readonly number[];
  /** eBPF programs it holds: the kernel's ID and its bpf_prog_type. */
  readonly bpfPrograms: readonly { readonly id: number; readonly kind: number }[];
  readonly bpfMaps: number;
  /** KVM virtual machines it runs, and their processors. */
  readonly virtualMachines: number;
  readonly virtualProcessors: number;
  /** Seconds its work ran on GPUs in all, and bytes its GPU buffers take up. */
  readonly gpuTime: number;
  readonly gpuMemory: number;
  /** Memory it touched that wasn't there yet: had to be entered in its map, or read from a disk. */
  readonly minorFaults: number;
  readonly majorFaults: number;
  /** Seconds its first thread was ready to run but had to wait for a processor. */
  readonly waited: number;
  /** Bytes in RAM: its own, from files, and shared with others. */
  readonly ownMemory: number;
  readonly fileMemory: number;
  readonly sharedMemory: number;
  /** Bytes mapped, whether in RAM or not. */
  readonly stack: number;
  readonly code: number;
  readonly libraryCode: number;
  /** The N of each /dev/videoN it has open, and x * 256 + y of each /dev/snd/pcmCxDyc. */
  readonly cameras: readonly number[];
  readonly microphones: readonly number[];
}

/** How fast something went between the last two looks at it, per second. */
export interface Pace {
  readonly read: number;
  readonly written: number;
  readonly yielded: number;
  readonly preempted: number;
  /** Seconds of GPU work per second: 0.5 kept a GPU engine busy half of the time. */
  readonly gpu: number;
  readonly minorFaults: number;
  readonly majorFaults: number;
  /** Seconds per second: 0.5 waited half of the time. */
  readonly waited: number;
}

const NANOS_PER_SECOND = 1e9;
/** Below this, a process counts as idle. The kernel counts in steps of 10 ms anyway. */
const IDLE = 0.001;

/** Every process. Free of DOM and Three.js, like the other stores. */
export class ProcessStore {
  readonly byId = new Map<number, Process>();
  private readonly idByPid = new Map<number, number>();
  private readonly usages = new Map<number, Usage>();
  private readonly loads = new Map<number, number>();
  private readonly activities = new Map<number, Activity>();
  private readonly paces = new Map<number, Pace>();
  /** How many processes run each file, and how many have loaded it as a library. */
  private readonly running = new Map<number, number>();
  private readonly loading = new Map<number, number>();
  private touched = new Set<number>();
  /** When the last pass was made, or null before the first one. */
  readNs: bigint | null = null;

  clear(): void {
    this.byId.clear();
    this.idByPid.clear();
    this.usages.clear();
    this.loads.clear();
    this.activities.clear();
    this.paces.clear();
    this.running.clear();
    this.loading.clear();
    this.touched.clear();
    this.readNs = null;
  }

  apply(
    processes: readonly Process[],
    pass: UsagePass | null,
    ends: Uint32Array | null,
    activities: readonly Activity[] = [],
  ): void {
    for (const process of processes) {
      const before = this.byId.get(process.id);
      this.count(this.running, before?.program, -1);
      this.count(this.running, process.program, 1);
      if (before?.libraries.join() !== process.libraries.join()) {
        before?.libraries.forEach((file) => {
          this.count(this.loading, file, -1);
        });
        process.libraries.forEach((file) => {
          this.count(this.loading, file, 1);
        });
      }
      this.byId.set(process.id, process);
      this.idByPid.set(process.pid, process.id);
    }
    if (pass !== null) {
      this.applyPass(pass);
    }
    for (const activity of activities) {
      this.applyActivity(activity);
    }
    for (const id of ends ?? []) {
      const process = this.byId.get(id);
      this.count(this.running, process?.program, -1);
      process?.libraries.forEach((file) => {
        this.count(this.loading, file, -1);
      });
      // The kernel may have given the number to another one already.
      if (process !== undefined && this.idByPid.get(process.pid) === id) {
        this.idByPid.delete(process.pid);
      }
      this.byId.delete(id);
      this.usages.delete(id);
      this.loads.delete(id);
      this.activities.delete(id);
      this.paces.delete(id);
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

  activity(id: number): Activity | undefined {
    return this.activities.get(id);
  }

  /** Undefined before the second look at it. */
  pace(id: number): Pace | undefined {
    return this.paces.get(id);
  }

  /** The one that has this number now. */
  withPid(pid: number): Process | undefined {
    return this.byId.get(this.idByPid.get(pid) ?? 0);
  }

  childrenOf(id: number): Process[] {
    return [...this.byId.values()].filter(({ parent }) => parent === id);
  }

  /** Whether any process runs this file. */
  isRunning(file: number): boolean {
    return this.running.has(file);
  }

  /** Whether any process has loaded this file as a library. */
  isLoaded(file: number): boolean {
    return this.loading.has(file);
  }

  /** IDs of those that have loaded this file as a library. */
  usersOf(library: number): number[] {
    return this.isLoaded(library)
      ? [...this.byId.values()].flatMap(({ id, libraries }) =>
          libraries.includes(library) ? id : [],
        )
      : [];
  }

  /** IDs of the files for which isRunning() or isLoaded() may have changed since the last call. */
  takeTouchedPrograms(): number[] {
    const files = [...this.touched];
    this.touched = new Set();
    return files;
  }

  private count(counts: Map<number, number>, file: number | undefined, change: number): void {
    if (file === undefined || file === 0) {
      return;
    }
    const count = (counts.get(file) ?? 0) + change;
    if (count > 0) {
      counts.set(file, count);
    } else {
      counts.delete(file);
    }
    this.touched.add(file);
  }

  private applyActivity(activity: Activity): void {
    const before = this.activities.get(activity.id);
    const seconds =
      before === undefined ? 0 : Number(activity.readNs - before.readNs) / NANOS_PER_SECOND;
    if (before !== undefined && seconds > 0) {
      const perSecond = (now: number | null, then: number | null) =>
        Math.max(0, (now ?? 0) - (then ?? 0)) / seconds;
      this.paces.set(activity.id, {
        read: perSecond(activity.read, before.read),
        written: perSecond(activity.written, before.written),
        yielded: perSecond(activity.yielded, before.yielded),
        preempted: perSecond(activity.preempted, before.preempted),
        gpu: perSecond(activity.gpuTime, before.gpuTime),
        minorFaults: perSecond(activity.minorFaults, before.minorFaults),
        majorFaults: perSecond(activity.majorFaults, before.majorFaults),
        waited: perSecond(activity.waited, before.waited),
      });
    }
    this.activities.set(activity.id, activity);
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
