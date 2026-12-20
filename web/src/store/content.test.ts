import { expect, it } from 'vitest';

import { ContentKind } from '../protocol/generated/procpolis/proto/content-kind.js';
import { ElfHardening } from '../protocol/generated/procpolis/proto/elf-hardening.js';
import {
  categoryOfName,
  CONTENT_CATEGORIES,
  contentCategory,
  describeHardening,
  describeProgram,
} from './content';
import { FsStore } from './fs-store';
import { columns, dir, file } from './testing';

const named = (name: string) => CONTENT_CATEGORIES[categoryOfName(name)] ?? 'unknown';

it('judges files by their names where nothing was read', () => {
  expect(named('libz.so.1.3')).toBe('library or object file');
  expect(named('notes.TXT')).toBe('text, document or configuration');
  expect(named('sshd.service')).toBe('text, document or configuration');
  expect(named('README')).toBe('text, document or configuration');
  expect(named('icon.svg')).toBe('pictures, sounds and fonts');
  expect(named('setup.py')).toBe('script or source code');
  expect(named('kernel.tar.zst')).toBe('archive or package');
  expect(named('.bashrc')).toBe('unknown'); // a hidden name, not an extension
  expect(named('data')).toBe('unknown');
});

it('trusts what the collector read over the name', () => {
  const store = new FsStore();
  store.applyCreates(
    columns([
      dir(1, 0, '/usr'),
      {
        ...file(2, 1, 10, 'tool.txt'),
        mode: 0o100755,
        program: { kind: ContentKind.Program, interpreter: '', hardening: 0 },
      },
      {
        ...file(3, 1, 10, 'run'),
        mode: 0o100755,
        program: { kind: ContentKind.Script, interpreter: 'sh', hardening: 0 },
      },
      {
        ...file(4, 1, 10, 'libc.so'),
        program: { kind: ContentKind.Other, interpreter: '', hardening: 0 },
      }, // a linker script
      { ...file(5, 1, 10, 'link'), target: 'tool.txt' },
    ]),
  );
  const category = (id: number) =>
    CONTENT_CATEGORIES[contentCategory(store, store.indexOf(id) ?? 0)] ?? 'none';
  expect(category(1)).toBe('none'); // folders are districts
  expect(category(2)).toBe('program');
  expect(category(3)).toBe('script or source code');
  expect(category(4)).toBe('library or object file');
  expect(category(5)).toBe('link or special file');
  expect(describeProgram(store.programs.get(store.indexOf(3) ?? 0))).toBe('a script for sh');
  expect(describeProgram(undefined)).toBeNull();
});

it('says which protections a program has and which it lacks', () => {
  const { Checked, Pie, NoExecStack, Relro, BindNow, StackProtector, Fortify } = ElfHardening;
  const all = Checked | Pie | NoExecStack | Relro | BindNow | StackProtector | Fortify;
  const program = (kind: ContentKind, hardening: number) => ({ kind, interpreter: '', hardening });
  expect(describeHardening(program(ContentKind.Program, all))).toBe(
    'PIE, NX stack, stack canary, FORTIFY, full RELRO',
  );
  expect(describeHardening(program(ContentKind.Library, Checked | NoExecStack | Relro))).toBe(
    'NX stack, partial RELRO · missing: stack canary, FORTIFY',
  );
  expect(describeHardening(program(ContentKind.Program, Checked))).toBe(
    'none · missing: PIE, NX stack, stack canary, FORTIFY, RELRO',
  );
  expect(describeHardening(program(ContentKind.Program, 0))).toBeNull(); // not read
  expect(describeHardening(undefined)).toBeNull();
});
