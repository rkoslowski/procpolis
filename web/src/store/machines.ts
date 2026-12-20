import type { Process, ProcessStore } from './processes';

// Virtual machines (track R2, ADR 0029): processes that hold KVM descriptors of a machine. Free of
// DOM and Three.js.

/** QEMU's -name: "guest=fedora,debug-threads=on" (as libvirt writes it) or "fedora". */
export function machineName(command: string): string | null {
  const args = command.split('\0');
  const at = args.indexOf('-name');
  const value = at < 0 ? undefined : args[at + 1];
  if (value === undefined || value === '') {
    return null;
  }
  const options = value.split(',');
  const guest = options.find((option) => option.startsWith('guest='));
  return guest === undefined ? (options[0] ?? null) : guest.slice('guest='.length) || null;
}

export interface Machine {
  readonly process: Process;
  readonly machines: number;
  readonly processors: number;
}

/** Every process that runs a virtual machine. */
export function virtualMachines(processes: ProcessStore): Machine[] {
  return [...processes.byId.values()].flatMap((process) => {
    const activity = processes.activity(process.id);
    const machines = activity?.virtualMachines ?? 0;
    return machines === 0
      ? []
      : [{ process, machines, processors: activity?.virtualProcessors ?? 0 }];
  });
}

export const describeMachines = ({
  machines,
  processors,
}: Pick<Machine, 'machines' | 'processors'>) =>
  `${machines === 1 ? '1 virtual machine' : `${String(machines)} virtual machines`} with ${processors === 1 ? '1 processor' : `${String(processors)} processors`}`;
