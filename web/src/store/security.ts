// What the protections of the kernel do, and whether they could be stronger (ADR 0015: the collector
// reports values, the judgment is made here). The sources are the kernel's documentation
// (admin-guide/sysctl, admin-guide/LSM, admin-guide/tainted-kernels) and the recommendations of the
// Kernel Self-Protection Project. Free of DOM and Three.js.

/** good: it protects. weak: it could be stronger. info: a trade-off, or nothing to judge. */
export type Mark = 'good' | 'weak' | 'info';

export interface Check {
  readonly mark: Mark;
  readonly about: string;
}

type Value = number | string;

/** A lookup for names from the stream. In a plain object, "constructor" would find something too. */
const table = <T>(entries: Readonly<Record<string, T>>): ReadonlyMap<string, T> =>
  new Map(Object.entries(entries));

interface Rule {
  readonly about: string;
  readonly judge: (value: Value) => Mark;
}

/** One of these values is good, every other one is weaker than it could be. */
const goodIf =
  (...values: Value[]) =>
  (value: Value): Mark =>
    values.includes(value) ? 'good' : 'weak';

/** Like goodIf, but the other values have good reasons too. */
const betterIf =
  (...values: Value[]) =>
  (value: Value): Mark =>
    values.includes(value) ? 'good' : 'info';

const atLeast =
  (least: number) =>
  (value: Value): Mark =>
    typeof value === 'number' && value >= least ? 'good' : 'weak';

const SETTINGS = table<Rule>({
  'Secure Boot': {
    about:
      'The firmware only starts a boot loader with a valid signature. Without it, somebody who gets hold of the disk can replace the boot loader or the kernel unnoticed.',
    judge: goodIf('on'),
  },
  Thunderbolt: {
    about:
      'What a device at a Thunderbolt or USB4 port may do. Such a device can reach memory by itself, so a malicious one could read it, even while the screen is locked. New devices should need your approval, and the IOMMU should shield memory from them.',
    judge: (value) => {
      const asks = !String(value).startsWith('any device');
      return String(value).includes('shielded') ? 'good' : asks ? 'info' : 'weak';
    },
  },
  lockdown: {
    about:
      'Keeps even root from changing the running kernel, for example with an unsigned module. Most distributions switch it on together with Secure Boot.',
    judge: goodIf('integrity', 'confidentiality'),
  },
  SELinux: {
    about:
      'Rules for what each program may do, on top of the file permissions. They bind the programs of root as well. Permissive only notes what it would have stopped. Some distributions use AppArmor instead.',
    judge: goodIf('enforcing'),
  },
  AppArmor: {
    about:
      'Profiles that say which files and rights a program may use, on top of the file permissions. They bind the programs of root as well. Only programs with a profile are limited. Other distributions use SELinux instead, which has rules for everything.',
    judge: goodIf('on'),
  },
  'module signatures': {
    about:
      'Whether the kernel refuses modules without a valid signature. A module has all the power of the kernel. Lockdown requires signatures as well.',
    judge: goodIf('required'),
  },
  IMA: {
    about:
      'Integrity measurement: the kernel takes a fingerprint of files before they are used, and can refuse changed ones. It is the base for proving to another machine what ran. Its rules are readable only with the right to administer the system, so whether it refuses files stays unknown. Few desktop systems give it rules.',
    judge: betterIf('measures files'),
  },
  EVM: {
    about:
      'Protects the security labels and rights of files with a signature, so they can’t be changed while the system is off. It needs a key that is loaded at boot.',
    judge: betterIf('on'),
  },
  'kernel.yama.ptrace_scope': {
    about:
      'Who may look into the memory of a running program. 0: every program of the same user, so a malicious one could read passwords from your browser. 1: only the program that started it, such as a debugger.',
    judge: atLeast(1),
  },
  'kernel.randomize_va_space': {
    about:
      'Puts programs at random places in memory, so an attacker doesn’t know where anything is. 2 includes the heap.',
    judge: atLeast(2),
  },
  'kernel.kptr_restrict': {
    about:
      'How files in /proc show addresses of the kernel, which help to attack it. 0: scrambled. 1: only to privileged programs. 2: to nobody.',
    judge: atLeast(1),
  },
  'kernel.dmesg_restrict': {
    about:
      'Whether only privileged users may read the log of the kernel, which can give away addresses and details about devices.',
    judge: atLeast(1),
  },
  'kernel.perf_event_paranoid': {
    about:
      'How closely ordinary users may measure the system. From 2 on, they can’t observe the kernel.',
    judge: atLeast(2),
  },
  'kernel.unprivileged_bpf_disabled': {
    about:
      'Whether ordinary users are kept from loading programs into the kernel. 0: they may. 1: they may not, until the restart. 2: they may not, but root can change it.',
    judge: atLeast(1),
  },
  'net.core.bpf_jit_harden': {
    about:
      'Makes compiled BPF programs harder to misuse for an attack, at the price of speed. Only root can read this setting.',
    judge: betterIf(1, 2),
  },
  'kernel.kexec_load_disabled': {
    about:
      'Whether it is forbidden to start another kernel without a restart, and so past the checks of the firmware. Recording a crash of the kernel (kdump) needs 0.',
    judge: betterIf(1),
  },
  'kernel.modules_disabled': {
    about:
      '1 forbids loading any further module until the restart. Desktops leave it at 0, because a device that you plug in may need one.',
    judge: betterIf(1),
  },
  'kernel.sysrq': {
    about:
      'What Alt+SysRq may do at the keyboard, even when the screen is locked. 0: nothing. 1: everything. 16: only write what is in memory to the disks. Other numbers are combinations.',
    judge: (value) => (value === 0 || value === 16 ? 'good' : value === 1 ? 'weak' : 'info'),
  },
  'kernel.io_uring_disabled': {
    about:
      'A fast way to read and write that has had many security holes. 0: everyone may use it. 1: only a chosen group. 2: nobody.',
    judge: betterIf(1, 2),
  },
  'user.max_user_namespaces': {
    about:
      'User namespaces let ordinary users build containers. Flatpak, Podman and browsers need them for their sandboxes, but they also open parts of the kernel that only root could reach before.',
    judge: () => 'info',
  },
  'vm.mmap_min_addr': {
    about:
      'The lowest address a program may use. It stops attacks that make the kernel follow an empty pointer.',
    judge: atLeast(65536),
  },
  'vm.unprivileged_userfaultfd': {
    about:
      'Whether ordinary users may stop the kernel in the middle of a memory access, which makes some attacks much easier.',
    judge: goodIf(0),
  },
  'fs.protected_symlinks': {
    about:
      'In shared folders such as /tmp, links of other users are not followed. They could lead a program to the wrong file.',
    judge: atLeast(1),
  },
  'fs.protected_hardlinks': {
    about:
      'Users may only make hard links to files that are theirs or that they may read and write.',
    judge: atLeast(1),
  },
  'fs.protected_fifos': {
    about:
      'In shared folders such as /tmp, programs don’t write into a pipe that another user has put there.',
    judge: atLeast(1),
  },
  'fs.protected_regular': {
    about:
      'In shared folders such as /tmp, programs don’t write into a file that another user has put there.',
    judge: atLeast(1),
  },
  'fs.suid_dumpable': {
    about:
      'What happens to the memory of a crashed program that had special rights. 0: it is not saved. 1: whoever started it can read it. 2: only root can.',
    judge: goodIf(0, 2),
  },
  'dev.tty.ldisc_autoload': {
    about:
      'Whether ordinary users can make the kernel load rarely used terminal drivers. Some of them have had security holes.',
    judge: betterIf(0),
  },
  'dev.tty.legacy_tiocsti': {
    about:
      'An old way for a program to type into your terminal. With 1, it can enter commands in your name.',
    judge: goodIf(0),
  },
  'net.ipv4.tcp_syncookies': {
    about: 'Keeps the network usable when somebody floods it with half-open connections.',
    judge: atLeast(1),
  },
});

/** Explains a setting. Null for one that isn't known here. */
export function checkSetting(name: string, value: Value): Check | null {
  const rule = SETTINGS.get(name);
  if (rule === undefined) {
    return null;
  }
  const isHidden = typeof value === 'string' && value.startsWith('readable only');
  return { about: rule.about, mark: isHidden ? 'info' : rule.judge(value) };
}

/** The options of the kernel's build that protect it: what they do, and the value to wish for. */
const OPTIONS = table<readonly [about: string, wanted: string | null]>({
  BPF_LSM: ['Security rules can be written as BPF programs.', null],
  CFI: ['Checks every indirect jump, so an attacker can’t bend it to other code.', 'y'],
  CFI_CLANG: ['Checks every indirect jump, so an attacker can’t bend it to other code.', 'y'],
  DEBUG_INFO_BTF: [
    'The kernel describes its own types. eBPF programs need that to run on every version.',
    null,
  ],
  FORTIFY_SOURCE: ['Copying more than fits into a buffer is noticed.', 'y'],
  HARDENED_USERCOPY: ['Checks the bounds when data moves between the kernel and programs.', 'y'],
  HZ: ['How many times per second the clock of the kernel ticks.', null],
  INIT_ON_ALLOC_DEFAULT_ON: [
    'Memory is emptied before it is handed out, so nothing old leaks.',
    'y',
  ],
  INIT_ON_FREE_DEFAULT_ON: [
    'Memory is emptied when it is given back. Stronger, but it costs speed.',
    null,
  ],
  IO_URING: ['A fast way to read and write many things at once.', null],
  LIVEPATCH: ['The running kernel can be repaired without a restart.', null],
  MODULE_SIG: ['Modules carry signatures, and the kernel checks them.', 'y'],
  MODULE_SIG_FORCE: ['Modules without a valid signature are refused.', 'y'],
  PREEMPT_DYNAMIC: [
    'How eagerly the kernel lets others go first can be chosen at the start.',
    null,
  ],
  RANDOMIZE_BASE: ['The kernel is at another address after every start (KASLR).', 'y'],
  RANDOMIZE_MEMORY: ['The memory areas of the kernel are at random addresses too.', 'y'],
  RUST: ['Drivers can be written in Rust, which rules out many memory errors.', null],
  SCHED_CLASS_EXT: ['The scheduler can be replaced by a BPF program.', null],
  SECURITY_LANDLOCK: ['Programs can lock themselves into a sandbox.', 'y'],
  SECURITY_LOCKDOWN_LSM: ['Lockdown is available.', 'y'],
  SECURITY_SELINUX: ['SELinux is available.', null],
  SLAB_FREELIST_HARDENED: ['The lists of free memory are protected against manipulation.', 'y'],
  SLAB_FREELIST_RANDOM: ['Free memory is handed out in random order.', 'y'],
  STACKPROTECTOR_STRONG: ['A written-over stack is noticed before the function returns.', 'y'],
  STRICT_KERNEL_RWX: ['Code of the kernel can’t be changed, and its data can’t be run.', 'y'],
  STRICT_MODULE_RWX: ['The same for modules.', 'y'],
  VMAP_STACK: ['A stack that grows too large hits a guard page instead of other data.', 'y'],
});

export function checkOption(name: string, value: Value): Check | null {
  const option = OPTIONS.get(name);
  if (option === undefined) {
    return null;
  }
  const [about, wanted] = option;
  return { about, mark: wanted === null ? 'info' : value === wanted ? 'good' : 'weak' };
}

/** What each security module does, in the words of somebody who has never heard of it. */
const GUARDS = table<string>({
  apparmor: 'Limits programs with profiles that name the files and rights they need.',
  bpf: 'Lets root add own rules, as small programs in the kernel.',
  capability: 'Splits the power of root into about 40 single rights.',
  evm: 'Notices when the owner or the rights of a file were changed behind the back of the system.',
  ima: 'Measures files before they are used, and can refuse those that were changed.',
  ipe: 'Can allow only programs that come from a verified image.',
  landlock: 'Lets a program give up rights by itself, as a sandbox.',
  lockdown: 'Keeps even root from changing the running kernel, if it is switched on.',
  selinux: 'Checks every access against a central set of rules.',
  yama: 'Limits who may look into other programs.',
});

export const aboutGuard = (name: string): string =>
  `${GUARDS.get(name) ?? 'A security module of the kernel.'} Every request to the kernel passes the guards in this order.`;

/** The state of a processor vulnerability, as the kernel words it. */
export function checkVulnerability(state: Value): Check {
  const text = String(state);
  return {
    about:
      'A hole in the design of processors. The kernel knows whether this one is affected and what it does about it.',
    mark: markVulnerability(text),
  };
}

function markVulnerability(text: string): Mark {
  if (/vulnerable/i.test(text)) {
    return 'weak'; // also "Mitigation: ...; SMT vulnerable"
  }
  if (/^unknown/i.test(text)) {
    return 'info'; // also "Unknown: No mitigations"
  }
  return /not affected|mitigation/i.test(text) ? 'good' : 'info';
}

/** The bits of /proc/sys/kernel/tainted, from bit 0 on. */
const TAINTS: readonly string[] = [
  'a proprietary module was loaded',
  'a module was loaded by force',
  'the processors are not meant to be used together',
  'a module was removed by force',
  'the processor reported a hardware error',
  'a memory page was in an impossible state',
  'a program asked for this mark',
  'the kernel crashed in one place and went on',
  'a table of the firmware was replaced',
  'the kernel printed a warning about itself',
  'a driver from the staging area was loaded',
  'the firmware has a bug that had to be worked around',
  'a module from outside of the kernel was loaded',
  'a module without a valid signature was loaded',
  'a processor hung for a long time',
  'the kernel was patched while it ran',
  'the distribution set its own mark',
  'the kernel was built with a random structure layout',
  'a test inside the kernel was run',
];

/** Why the kernel is marked as tainted. Empty if it isn't. */
export function taintReasons(taint: number): string[] {
  const reasons = TAINTS.filter((_, bit) => Math.floor(taint / 2 ** bit) % 2 === 1);
  return taint >= 2 ** TAINTS.length ? [...reasons, 'a reason that is not known here'] : reasons;
}

/** What the letters behind a module in /proc/modules say. */
export function checkModule(taint: string | null): Check {
  const about = 'A part of the kernel that was loaded when it was needed, such as a driver.';
  if (taint === null) {
    return { about: `${about} It belongs to this kernel and is signed.`, mark: 'good' };
  }
  const unsigned = taint.includes('E');
  const remarks = [
    taint.includes('O') ? ' It comes from outside of the kernel.' : '',
    taint.includes('P') ? ' Its source code is secret.' : '',
    unsigned ? ' It has no signature that this kernel trusts.' : '',
  ];
  return { about: about + remarks.join(''), mark: unsigned ? 'weak' : 'info' };
}
