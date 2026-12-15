import { describe, expect, it } from 'vitest';

import { takeToken } from './token';

const TOKEN = '0123456789abcdef'.repeat(4);

function fakeBrowser(hash: string, stored: string | null = null) {
  const items = new Map<string, string>();
  if (stored !== null) {
    items.set('procpolis.token', stored);
  }
  const replaced: string[] = [];
  return {
    location: { hash, pathname: '/', search: '' },
    history: {
      replaceState: (_data: unknown, _unused: string, url?: string) => {
        replaced.push(url ?? '');
      },
    },
    storage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => {
        items.set(key, value);
      },
    },
    items,
    replaced,
  };
}

describe('takeToken', () => {
  it('takes the token from the fragment, removes it from the URL and stores it', () => {
    const b = fakeBrowser(`#t=${TOKEN}`);
    expect(takeToken(b.location, b.history, b.storage)).toBe(TOKEN);
    expect(b.replaced).toEqual(['/']);
    expect(b.items.get('procpolis.token')).toBe(TOKEN);
  });

  it('falls back to this tab’s stored token after a reload', () => {
    const b = fakeBrowser('', TOKEN);
    expect(takeToken(b.location, b.history, b.storage)).toBe(TOKEN);
    expect(b.replaced).toEqual([]);
  });

  it('rejects malformed tokens, but still removes them from the URL', () => {
    for (const bad of ['short', TOKEN.toUpperCase(), `${TOKEN}0`, `${TOKEN.slice(1)}g`, '']) {
      const b = fakeBrowser(`#t=${bad}`);
      expect(takeToken(b.location, b.history, b.storage)).toBeNull();
      expect(b.replaced).toEqual(['/']);
    }
  });

  it('returns null without any token', () => {
    const b = fakeBrowser('');
    expect(takeToken(b.location, b.history, b.storage)).toBeNull();
  });
});
