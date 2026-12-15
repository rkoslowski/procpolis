/** Privileges an executable grants to whoever starts it. Bit n of a mask is capability n. */
export interface Capabilities {
  readonly permitted: bigint;
  /** Granted only if the starting process has them in its own inheritable set too. */
  readonly inheritable: bigint;
  /** The program has them from the start. */
  readonly effective: boolean;
  /** Not 0: they count only in containers whose root is this user. */
  readonly rootUid: number;
}

/** In the order of linux/capability.h: the position is the number. */
const NAMES = [
  'chown',
  'dac_override',
  'dac_read_search',
  'fowner',
  'fsetid',
  'kill',
  'setgid',
  'setuid',
  'setpcap',
  'linux_immutable',
  'net_bind_service',
  'net_broadcast',
  'net_admin',
  'net_raw',
  'ipc_lock',
  'ipc_owner',
  'sys_module',
  'sys_rawio',
  'sys_chroot',
  'sys_ptrace',
  'sys_pacct',
  'sys_admin',
  'sys_boot',
  'sys_nice',
  'sys_resource',
  'sys_time',
  'sys_tty_config',
  'mknod',
  'lease',
  'audit_write',
  'audit_control',
  'setfcap',
  'mac_override',
  'mac_admin',
  'syslog',
  'wake_alarm',
  'block_suspend',
  'audit_read',
  'perfmon',
  'bpf',
  'checkpoint_restore',
];

/** The capabilities in a mask, such as ["cap_net_raw"]. Unknown ones appear by number. */
export function capabilityNames(mask: bigint): string[] {
  const names: string[] = [];
  for (let bit = 0; bit < 64; bit++) {
    if ((mask >> BigInt(bit)) & 1n) {
      names.push(`cap_${NAMES[bit] ?? String(bit)}`);
    }
  }
  return names;
}
