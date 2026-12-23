import type { FactStore } from './facts';
import type { Activity, Process, ProcessStore } from './processes';

// What a process holds besides files: input devices and eBPF programs (ADR 0028, track R1). Free of
// DOM and Three.js.

/** The kernel's enum bpf_prog_type (include/uapi/linux/bpf.h), in plain words. Values never change. */
const BPF_KINDS: readonly string[] = [
  'unspecified',
  'filters the packets of one socket',
  'watches a kernel function (kprobe)',
  'sorts network traffic (tc)',
  'acts on network traffic (tc)',
  'watches a tracepoint',
  'handles packets as they arrive (XDP)',
  'counts performance events',
  'filters the packets of a control group',
  'decides about sockets of a control group',
  'routes packets into tunnels',
  'routes packets out of tunnels',
  'routes packets through tunnels',
  'tunes TCP connections',
  'steers data between sockets',
  'decides which devices a control group may use',
  'steers messages between sockets',
  'watches a tracepoint (raw)',
  'decides about addresses of a control group',
  'routes by segments (IPv6)',
  'decodes infrared remote controls',
  'picks a socket for a port',
  'reads packet headers',
  'decides about settings (sysctl) of a control group',
  'watches a tracepoint and may change it',
  'decides about socket options of a control group',
  'traces kernel functions (fentry, fexit)',
  'replaces kernel functions (struct_ops, such as sched_ext)',
  'extends another eBPF program',
  'a security rule (BPF LSM)',
  'picks a socket for a packet',
  'calls the kernel for its program',
  'filters packets (netfilter)',
];

export const bpfKind = (kind: number): string => BPF_KINDS[kind] ?? `kind ${String(kind)}`;

export interface InputDevice {
  readonly name: string;
  /** keyboard, mouse, touchpad, buttons, …, or '' if udev doesn't say. */
  readonly kind: string;
}

/** The input devices a process has open, as the facts "input devices" describe them. */
export function inputsOf(activity: Activity | undefined, facts: FactStore): InputDevice[] {
  return (activity?.inputs ?? []).map((number) => {
    const item = `event${String(number)}`;
    return {
      name: facts.text('input devices', item, 'name') ?? item,
      kind: facts.text('input devices', item, 'kind') ?? '',
    };
  });
}

/** The facts about cameras and capture devices for sound. */
export const WATCHERS = 'cameras and microphones';

/** The items of WATCHERS that a process has open. */
const watchersOf = (activity: Activity | undefined): string[] => [
  ...(activity?.cameras ?? []).map((number) => `video${String(number)}`),
  ...(activity?.microphones ?? []).map(
    (number) => `pcmC${String(number >> 8)}D${String(number & 255)}c`,
  ),
];

/** The names of the cameras and microphones that a process has open. */
export const watchedBy = (activity: Activity | undefined, facts: FactStore): string[] =>
  watchersOf(activity).map((item) => facts.text(WATCHERS, item, 'name') ?? item);

/** Which processes have each camera and microphone open, by its item among the facts. */
export function watcherHolders(processes: ProcessStore): Map<string, number[]> {
  const result = new Map<string, number[]>();
  for (const id of processes.byId.keys()) {
    for (const item of watchersOf(processes.activity(id))) {
      result.set(item, [...(result.get(item) ?? []), id]);
    }
  }
  return result;
}

/**
 * Programs that read every keyboard because they are the desktop: the compositor hands keys to the
 * window in front, logind hands the devices to the session. Only from below /usr, where users can't
 * write, so that naming oneself "gnome-shell" isn't enough.
 */
const DESKTOP = new Set([
  'gnome-shell',
  'mutter',
  'kwin_wayland',
  'sway',
  'Hyprland',
  'weston',
  'labwc',
  'wayfire',
  'river',
  'niri',
  'cosmic-comp',
  'Xorg',
  'systemd-logind',
]);

export function isDesktop({ exe }: Process): boolean {
  return exe.startsWith('/usr/') && DESKTOP.has(exe.slice(exe.lastIndexOf('/') + 1));
}

/** eBPF programs by kind, with the processes that hold them: for the Reichstag. */
export function bpfHolders(
  processes: ProcessStore,
): Map<number, { ids: Set<number>; people: number[] }> {
  const result = new Map<number, { ids: Set<number>; people: number[] }>();
  for (const { id } of processes.byId.values()) {
    for (const program of processes.activity(id)?.bpfPrograms ?? []) {
      const entry = result.get(program.kind) ?? { ids: new Set<number>(), people: [] };
      entry.ids.add(program.id);
      if (!entry.people.includes(id)) {
        entry.people.push(id);
      }
      result.set(program.kind, entry);
    }
  }
  return result;
}
