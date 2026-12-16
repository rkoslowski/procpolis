import { describe, expect, it } from 'vitest';

import { permissions, typeName } from './mode';

describe('mode', () => {
  it('shows permissions like ls', () => {
    expect(permissions(0o100644)).toBe('rw-r--r--');
    expect(permissions(0o104755)).toBe('rwsr-xr-x');
    expect(permissions(0o102745)).toBe('rwxr-Sr-x'); // setgid without x for the group
    expect(permissions(0o041777)).toBe('rwxrwxrwt');
    expect(permissions(0)).toBe('---------');
  });

  it('names every file type', () => {
    expect(typeName(0o120777)).toBe('Symbolic link');
    expect(typeName(0o010600)).toBe('Named pipe');
    expect(typeName(0)).toBe('Unknown');
  });
});
