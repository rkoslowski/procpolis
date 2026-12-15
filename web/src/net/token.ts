// The access token arrives in the URL fragment (`#t=<64 hex digits>`), which the browser never
// sends to any server. It is removed from the address bar right away, so it doesn't stay in
// history or end up in a screenshot, and kept in sessionStorage so a reload of the same tab
// still works (ADR 0006).

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const STORAGE_KEY = 'procpolis.token';

interface LocationLike {
  readonly hash: string;
  readonly pathname: string;
  readonly search: string;
}

interface HistoryLike {
  replaceState(data: unknown, unused: string, url?: string): void;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

/** Takes the token from the fragment (or from this tab's storage). Null if there is none. */
export function takeToken(
  location: LocationLike,
  history: HistoryLike,
  storage: StorageLike,
): string | null {
  const fromFragment = new URLSearchParams(location.hash.slice(1)).get('t');
  if (fromFragment !== null) {
    history.replaceState(null, '', location.pathname + location.search);
    if (!TOKEN_PATTERN.test(fromFragment)) {
      return null;
    }
    storage.setItem(STORAGE_KEY, fromFragment);
    return fromFragment;
  }
  const stored = storage.getItem(STORAGE_KEY);
  return stored !== null && TOKEN_PATTERN.test(stored) ? stored : null;
}
