import { describe, expect, it } from 'vitest';

import { AclTag } from '../protocol/generated/procpolis/proto/acl-tag.js';
import { describeAcl, isAclTag, selinuxType } from './xattrs';

describe('xattrs', () => {
  it('writes an ACL in plain words, with names where they are known', () => {
    const names = (_tag: AclTag, id: number) => (id === 1000 ? 'alice' : String(id));
    expect(
      describeAcl(
        [
          { tag: AclTag.UserObj, permissions: 6, id: 0 },
          { tag: AclTag.User, permissions: 4, id: 1000 },
          { tag: AclTag.Group, permissions: 5, id: 10 },
          { tag: AclTag.Mask, permissions: 5, id: 0 },
          { tag: AclTag.Other, permissions: 0, id: 0 },
        ],
        names,
      ),
    ).toBe('owner: rw-, user alice: r--, group 10: r-x, at most: r-x, others: ---');
  });

  it('knows the six tags and nothing else', () => {
    expect([0, 1, 2, 3, 4, 8, 16, 32, 64].map(isAclTag)).toEqual([
      false,
      true,
      true,
      false,
      true,
      true,
      true,
      true,
      false,
    ]);
  });

  it('takes the type out of a label', () => {
    expect(selinuxType('system_u:object_r:bin_t:s0')).toBe('bin_t');
    expect(selinuxType('system_u:object_r:container_file_t:s0:c1,c2')).toBe('container_file_t');
    expect(selinuxType('nonsense')).toBe('');
  });
});
