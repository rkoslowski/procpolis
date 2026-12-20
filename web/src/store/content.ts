import { ContentKind } from '../protocol/generated/procpolis/proto/content-kind.js';
import { ElfHardening } from '../protocol/generated/procpolis/proto/elf-hardening.js';
import type { FsStore } from './fs-store';
import { FileType, fileType } from './mode';

// What a file is (ADR 0028, track R1). The collector reads the start of files that can be run and of
// libraries; every other file is judged by its name, which costs nothing but can be wrong. Free of
// DOM and Three.js.

export interface Program {
  readonly kind: ContentKind;
  /** Scripts: "python3", "sh", … Decoded like names. */
  readonly interpreter: string;
  /** Programs and libraries: ElfHardening bits, 0 if not read. */
  readonly hardening: number;
}

export const CONTENT_CATEGORIES = [
  'program',
  'library or object file',
  'script or source code',
  'text, document or configuration',
  'pictures, sounds and fonts',
  'archive or package',
  'link or special file',
] as const;

const NONE = -1;

const BY_EXTENSION = new Map<string, number>();
const extensions: readonly (readonly [number, string])[] = [
  [1, 'a o ko'],
  [
    2,
    'py sh bash zsh fish pl pm rb js mjs cjs ts lua tcl php c h cc cpp cxx hpp hh rs go java kt cs swift s asm vala el scm awk sed cmake mk m4 bpf',
  ],
  [
    3,
    'txt md rst html htm xml json yaml yml toml ini conf cfg desktop service socket timer target mount path slice scope rules policy pc csv tex pdf doc docx odt rtf log list repo te fc if po pot mo',
  ],
  [
    4,
    'png jpg jpeg gif svg svgz webp ico bmp xpm tif tiff avif jxl wav ogg oga mp3 flac opus mp4 webm mkv avi mov ttf otf woff woff2 pcf pfb',
  ],
  [5, 'gz xz bz2 zst zip tar tgz rpm deb jar 7z lz4 lzma cpio squashfs'],
];
for (const [category, words] of extensions) {
  for (const extension of words.split(' ')) {
    BY_EXTENSION.set(extension, category);
  }
}
/** Names without an extension that say what they are. */
const TEXT_NAMES = new Set([
  'readme',
  'license',
  'copying',
  'authors',
  'changelog',
  'news',
  'makefile',
]);

const FROM_PROGRAM: Readonly<Record<ContentKind, number>> = {
  [ContentKind.Program]: 0,
  [ContentKind.Library]: 1,
  [ContentKind.OtherElf]: 1,
  [ContentKind.Script]: 2,
  [ContentKind.Other]: NONE, // then its name decides
};

/** The category of a name alone: "libz.so.1" is a library, "notes.txt" a text. */
export function categoryOfName(name: string): number {
  const lower = name.toLowerCase();
  if (lower.endsWith('.so') || lower.includes('.so.')) {
    return 1;
  }
  const dot = lower.lastIndexOf('.');
  if (dot <= 0) {
    return TEXT_NAMES.has(lower) ? 3 : NONE; // ".bashrc" is a name, not an extension
  }
  return BY_EXTENSION.get(lower.slice(dot + 1)) ?? NONE;
}

/** The index of the category of `row` in CONTENT_CATEGORIES, or -1 for folders and unknown data. */
export function contentCategory(store: FsStore, row: number): number {
  const type = fileType(store.modes[row] ?? 0);
  if (type === FileType.Directory) {
    return NONE;
  }
  if (type !== FileType.Regular) {
    return 6;
  }
  const program = store.programs.get(row);
  const read = program === undefined ? NONE : FROM_PROGRAM[program.kind];
  return read === NONE ? categoryOfName(store.names[row] ?? '') : read;
}

// What each protection stops, in the words checksec uses. PIE goes first: libraries leave it out.
const PROTECTIONS: readonly (readonly [ElfHardening, string])[] = [
  [ElfHardening.Pie, 'PIE'],
  [ElfHardening.NoExecStack, 'NX stack'],
  [ElfHardening.StackProtector, 'stack canary'],
  [ElfHardening.Fortify, 'FORTIFY'],
];

/**
 * For the inspector: how a program or library protects itself against memory bugs, or null if not
 * read. PIE: loads at a random address. NX: data on the stack can't run as code. RELRO: the table of
 * library addresses becomes read-only (full: all filled in at start, BIND_NOW). Canary and FORTIFY:
 * the compiler checks stack frames and the length of copies.
 */
export function describeHardening(program: Program | undefined): string | null {
  const bits = program?.hardening ?? 0;
  if ((bits & ElfHardening.Checked) === 0) {
    return null;
  }
  const has = (flag: ElfHardening) => (bits & flag) !== 0;
  const present: string[] = [];
  const missing: string[] = [];
  const library = program?.kind === ContentKind.Library;
  for (const [flag, name] of PROTECTIONS) {
    if (!(library && flag === ElfHardening.Pie)) {
      (has(flag) ? present : missing).push(name);
    }
  }
  if (has(ElfHardening.Relro)) {
    present.push(has(ElfHardening.BindNow) ? 'full RELRO' : 'partial RELRO');
  } else {
    missing.push('RELRO');
  }
  const text = present.length === 0 ? 'none' : present.join(', ');
  return missing.length === 0 ? text : `${text} · missing: ${missing.join(', ')}`;
}

/** For the inspector: what the collector found at the start of the file, or null. */
export function describeProgram(program: Program | undefined): string | null {
  switch (program?.kind) {
    case ContentKind.Program:
      return 'a program (ELF)';
    case ContentKind.Library:
      return 'a shared library (ELF)';
    case ContentKind.OtherElf:
      return 'ELF, but neither program nor library (an object file?)';
    case ContentKind.Script:
      return program.interpreter === '' ? 'a script' : `a script for ${program.interpreter}`;
    case ContentKind.Other:
      return 'neither ELF nor a script';
    default:
      return null;
  }
}
