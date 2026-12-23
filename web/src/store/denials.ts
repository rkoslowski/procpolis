import { isSelinuxLabel, selinuxType } from './xattrs';

// What SELinux or AppArmor refused (ADR 0027). Free of DOM and Three.js.

/** Something was refused, or would have been if the domain or profile didn't only note it. */
export interface Denial {
  /** ID of the process, or 0 if it isn't in the city. */
  readonly process: number;
  readonly pid: number;
  /** Its name as the kernel knows it. Empty for denials that a program reports. */
  readonly command: string;
  /** Such as "read open". */
  readonly permissions: string;
  /** What kind of thing it wanted: "file", "dbus", "tcp_socket", … */
  readonly targetClass: string;
  /** SELinux: the labels of who asked and of what it asked for. AppArmor: its profile, and the path or right. */
  readonly source: string;
  readonly target: string;
  /** The file or name, if the record says. */
  readonly name: string;
  /** Only noted, not refused. */
  readonly permissive: boolean;
  /** Reported by a program that enforces SELinux itself, such as the message bus. */
  readonly fromProgram: boolean;
}

/** What the rules are about: the type in an SELinux label, all of it for AppArmor, whose rules name no types. */
const subject = (denial: Denial, label: string): string =>
  isSelinuxLabel(denial.source) ? selinuxType(label) : label;

/** All denials of one rule: who, of what kind, what. */
export interface Refusal {
  readonly key: string;
  readonly source: string;
  readonly target: string;
  readonly targetClass: string;
  /** Every permission it was refused, in the order they came. */
  readonly permissions: Set<string>;
  count: number;
  last: Denial;
  /** When that was, in seconds of the page's clock. */
  at: number;
}

/** A policy has thousands of rules, but a running system breaks only a few. */
const MAX_REFUSALS = 1000;

/** Counts since the page was opened. */
export class DenialStore {
  private readonly refusals = new Map<string, Refusal>();
  total = 0;

  apply(denials: readonly Denial[], now = 0): void {
    for (const denial of denials) {
      this.total += 1;
      const source = subject(denial, denial.source);
      const target = subject(denial, denial.target);
      const key = [source, target, denial.targetClass].join('\0');
      const refusal = this.refusals.get(key) ?? {
        key,
        source,
        target,
        targetClass: denial.targetClass,
        permissions: new Set<string>(),
        count: 0,
        last: denial,
        at: now,
      };
      refusal.count += 1;
      refusal.last = denial;
      refusal.at = now;
      denial.permissions
        .split(' ')
        .filter((permission) => permission !== '')
        .forEach((permission) => refusal.permissions.add(permission));
      // The one seen last goes to the end, so the first one is the one to forget.
      this.refusals.delete(key);
      this.refusals.set(key, refusal);
      if (this.refusals.size > MAX_REFUSALS) {
        this.refusals.delete(this.refusals.keys().next().value ?? '');
      }
    }
  }

  clear(): void {
    this.refusals.clear();
    this.total = 0;
  }

  list(): Refusal[] {
    return [...this.refusals.values()];
  }
}
