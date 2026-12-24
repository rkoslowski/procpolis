import { SignalCause } from '../protocol/generated/procpolis/proto/signal-cause.js';

// Who sent signals to whom, and whom the kernel ended because memory ran out (ADR 0032). Free of DOM
// and Three.js.

export { SignalCause };

/** A process got a signal from another one, or from the kernel. */
export interface Signal {
  /** ID of the process, or 0 if it isn't in the city. */
  readonly process: number;
  readonly pid: number;
  /** Its name as the kernel knows it. */
  readonly command: string;
  /** ID of the file that it runs, or 0. */
  readonly program: number;
  readonly number: number;
  readonly cause: SignalCause;
  /** The same about who sent it; 0 and empty if that was the kernel. */
  readonly sender: number;
  readonly senderPid: number;
  readonly senderCommand: string;
}

export interface Received extends Signal {
  /** In seconds, on the clock that was given to apply(). */
  readonly at: number;
}

/** How many are kept for each process, and how many victims in all. */
const MAX_PER_PROCESS = 5;
const MAX_VICTIMS = 50;

/** What came since the page was opened. */
export class SignalStore {
  private readonly byProcess = new Map<number, Received[]>();

  clear(): void {
    this.byProcess.clear();
  }
  /** Whom the kernel ended because memory ran out, the latest first. */
  victims: readonly Received[] = [];

  /** `now` is in seconds, from any clock that only goes forward. */
  apply(signals: readonly Signal[], now: number): void {
    for (const signal of signals) {
      const received = { ...signal, at: now };
      if (signal.cause === SignalCause.OutOfMemory) {
        this.victims = [received, ...this.victims].slice(0, MAX_VICTIMS);
      }
      if (signal.process !== 0) {
        const before = this.byProcess.get(signal.process) ?? [];
        this.byProcess.set(signal.process, [received, ...before].slice(0, MAX_PER_PROCESS));
      }
    }
  }

  /** Forgets what processes got that are gone. */
  forget(ended: Uint32Array | null): void {
    for (const id of ended ?? []) {
      this.byProcess.delete(id);
    }
  }

  /** The last ones that a process got, the latest first. */
  of(process: number): readonly Received[] {
    return this.byProcess.get(process) ?? [];
  }

  /** Whether memory ran out and the kernel ended this process. */
  isVictim(process: number): boolean {
    return process !== 0 && this.victims.some((victim) => victim.process === process);
  }

  victimsOf(program: number): Received[] {
    return this.victims.filter((victim) => victim.program === program);
  }
}
