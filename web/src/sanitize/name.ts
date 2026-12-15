// Names from the stream are attacker-controlled: anyone who can create a file or start a process
// chooses its name. Before such a name reaches the page it goes through displayName(), and then
// only into textContent or SDF text, never into HTML (CLAUDE.md, ADR 0006).

const DEFAULT_MAX_LENGTH = 80;

/**
 * Code points that would hide, reorder or fake text: C0 and C1 controls, bidirectional overrides
 * and isolates (the "Trojan Source" trick: `‮gpj.exe` displays as `exe.jpg`), and invisible
 * characters such as zero-width spaces.
 */
function isDeceptive(codePoint: number): boolean {
  return (
    codePoint <= 0x1f ||
    (codePoint >= 0x7f && codePoint <= 0x9f) ||
    codePoint === 0x061c || // Arabic letter mark
    codePoint === 0x200b || // zero-width space
    codePoint === 0x200c || // zero-width non-joiner
    codePoint === 0x200d || // zero-width joiner
    codePoint === 0x200e || // left-to-right mark
    codePoint === 0x200f || // right-to-left mark
    (codePoint >= 0x202a && codePoint <= 0x202e) || // embeddings and overrides
    (codePoint >= 0x2066 && codePoint <= 0x2069) || // isolates
    codePoint === 0xfeff // zero-width no-break space
  );
}

function escapeCodePoint(codePoint: number): string {
  return `⟨U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}⟩`;
}

/**
 * Makes an untrusted name safe and honest to display: every deceptive code point becomes a
 * visible escape such as `⟨U+202E⟩`, and the result is clamped to `maxLength` code points.
 * Invalid UTF-8 has already become U+FFFD in the store's TextDecoder, which is visible as is.
 */
export function displayName(raw: string, maxLength = DEFAULT_MAX_LENGTH): string {
  let out = '';
  let length = 0;
  for (const char of raw) {
    if (length >= maxLength) {
      return out + '…';
    }
    const codePoint = char.codePointAt(0) ?? 0;
    out += isDeceptive(codePoint) ? escapeCodePoint(codePoint) : char;
    length += 1;
  }
  return out;
}
