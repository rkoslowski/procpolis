import { describe, expect, it } from 'vitest';

import { displayName } from './name';

describe('displayName', () => {
  it('keeps ordinary names, including non-Latin ones', () => {
    expect(displayName('README.md')).toBe('README.md');
    expect(displayName('Übersicht – 日本語.txt')).toBe('Übersicht – 日本語.txt');
  });

  it('makes control characters visible', () => {
    expect(displayName('a\nb')).toBe('a⟨U+000A⟩b');
    expect(displayName('\u001b[31mred')).toBe('⟨U+001B⟩[31mred');
    expect(displayName('nul\u0000')).toBe('nul⟨U+0000⟩');
    expect(displayName('c1\u0085')).toBe('c1⟨U+0085⟩');
  });

  it('defuses bidirectional overrides (Trojan Source)', () => {
    expect(displayName('invoice‮gpj.exe')).toBe('invoice⟨U+202E⟩gpj.exe');
    expect(displayName('⁦x⁩')).toBe('⟨U+2066⟩x⟨U+2069⟩');
  });

  it('makes invisible characters visible', () => {
    expect(displayName('pay​pal')).toBe('pay⟨U+200B⟩pal');
    expect(displayName('﻿bom')).toBe('⟨U+FEFF⟩bom');
  });

  it('leaves HTML as plain text; it is never parsed as HTML anyway', () => {
    expect(displayName('<img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(1)>');
  });

  it('clamps long names by code points, not UTF-16 units', () => {
    expect(displayName('x'.repeat(100), 10)).toBe('x'.repeat(10) + '…');
    expect(displayName('😀'.repeat(5), 3)).toBe('😀😀😀…');
    expect(displayName('abc', 3)).toBe('abc');
  });
});
