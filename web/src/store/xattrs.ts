// What the extended attributes of a file say: its SELinux label, its ACLs and the names of the rest.

import { AclTag } from '../protocol/generated/procpolis/proto/acl-tag.js';

/** One entry of a POSIX ACL. */
export interface AclEntry {
  readonly tag: AclTag;
  /** 4 read, 2 write, 1 execute. */
  readonly permissions: number;
  /** The user or group for User and Group entries; 0 for the others. */
  readonly id: number;
}

export interface Acl {
  /** Who may do what with this entity. Empty if the permission bits say it all. */
  readonly access: readonly AclEntry[];
  /** Only folders: what everything created inside them gets. */
  readonly defaults: readonly AclEntry[];
}

const TAGS = new Set<number>([
  AclTag.UserObj,
  AclTag.User,
  AclTag.GroupObj,
  AclTag.Group,
  AclTag.Mask,
  AclTag.Other,
]);

/** Whether a number from the wire is one of the six tags that exist. */
export function isAclTag(tag: number): tag is AclTag {
  return TAGS.has(tag);
}

const rwx = (permissions: number) =>
  (permissions & 4 ? 'r' : '-') + (permissions & 2 ? 'w' : '-') + (permissions & 1 ? 'x' : '-');

/**
 * An ACL as getfacl writes it, such as "user::rw-, user 1000: r--, mask: r--". `nameOf` turns the
 * number of a user or group into a name.
 */
export function describeAcl(
  entries: readonly AclEntry[],
  nameOf: (tag: AclTag, id: number) => string,
): string {
  return entries
    .map(({ tag, permissions, id }) => {
      const who: Record<number, string> = {
        [AclTag.UserObj]: 'owner',
        [AclTag.User]: `user ${nameOf(tag, id)}`,
        [AclTag.GroupObj]: 'owning group',
        [AclTag.Group]: `group ${nameOf(tag, id)}`,
        [AclTag.Mask]: 'at most',
        [AclTag.Other]: 'others',
      };
      return `${who[tag] ?? String(tag)}: ${rwx(permissions)}`;
    })
    .join(', ');
}

/** The type of an SELinux label: "bin_t" in "system_u:object_r:bin_t:s0". Empty if it has none. */
export function selinuxType(label: string): string {
  return label.split(':')[2] ?? '';
}

/** Types that the policy gives what it has no rule for. */
const NO_RULE = new Set(['unlabeled_t', 'file_t', 'default_t']);
const CONTAINER = new Set(['container_file_t', 'container_ro_file_t', 'container_var_lib_t']);

/** Categories of the SELinux lens, in the order of LABEL_CATEGORIES. -1 for none of them. */
export const LABEL_CATEGORIES = [
  'no rule in the policy',
  'starts a confined program',
  'container content',
] as const;

export function labelCategory(label: string): number {
  const type = selinuxType(label);
  if (NO_RULE.has(type)) {
    return 0;
  }
  // bin_t is the label of every unconfined program; *_exec_t ones switch into their own domain.
  if (type.endsWith('_exec_t')) {
    return 1;
  }
  return CONTAINER.has(type) ? 2 : -1;
}
