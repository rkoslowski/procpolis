// What st_mode says: the file type in the upper bits, permissions in the lower twelve (inode(7)).

const TYPE_MASK = 0o170000;

export const FileType = {
  Socket: 0o140000,
  Symlink: 0o120000,
  Regular: 0o100000,
  BlockDevice: 0o060000,
  Directory: 0o040000,
  CharDevice: 0o020000,
  Pipe: 0o010000,
} as const;

export const SETUID = 0o4000;
export const SETGID = 0o2000;
export const STICKY = 0o1000;
export const WRITE_BY_OTHERS = 0o002;

export function fileType(mode: number): number {
  return mode & TYPE_MASK;
}

const TYPE_NAMES = new Map<number, string>([
  [FileType.Socket, 'Socket'],
  [FileType.Symlink, 'Symbolic link'],
  [FileType.Regular, 'File'],
  [FileType.BlockDevice, 'Block device'],
  [FileType.Directory, 'Folder'],
  [FileType.CharDevice, 'Character device'],
  [FileType.Pipe, 'Named pipe'],
]);

export function typeName(mode: number): string {
  return TYPE_NAMES.get(fileType(mode)) ?? 'Unknown';
}

/** Permissions the way ls shows them, such as "rwsr-xr-x". */
export function permissions(mode: number): string {
  const triple = (shift: number, special: number, letter: string): string => {
    const bits = mode >> shift;
    const execute = (bits & 1) !== 0;
    const last = mode & special ? (execute ? letter : letter.toUpperCase()) : execute ? 'x' : '-';
    return (bits & 4 ? 'r' : '-') + (bits & 2 ? 'w' : '-') + last;
  };
  return triple(6, SETUID, 's') + triple(3, SETGID, 's') + triple(0, STICKY, 't');
}
