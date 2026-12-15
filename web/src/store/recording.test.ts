import { expect, it } from 'vitest';

import golden from '../../../tests/fixtures/small.txt?raw';
import recording from '../../../tests/fixtures/small.ppr?inline';
import { FrameFlags } from '../protocol/generated/procpolis/proto/frame-flags.js';
import { readServerMessage, type Coverage, type ServerMessage } from '../protocol/reader';
import { ChangeLog } from './changes';
import { FsStore } from './fs-store';
import type { Mount } from './mounts';

// The C++ replay and this store read the same recording and must end in the same state (ADR 0014).
// The expected text comes from procpolis-inspect --canonical; see tests/unit/golden_test.cpp.

/** Splits a recording into messages. Each one is a copy, like what a WebSocket delivers. */
function messagesOf(bytes: Uint8Array): (ServerMessage | null)[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const messages: (ServerMessage | null)[] = [];
  for (let at = 0; at < bytes.length;) {
    const end = at + 4 + view.getUint32(at, true);
    messages.push(readServerMessage(bytes.slice(at, end)));
    at = end;
  }
  return messages;
}

const toBytes = (escaped: string) =>
  Uint8Array.from(
    [...escaped.matchAll(/\\x(..)|([^])/g)].map(([, hex, char = '']) =>
      hex === undefined ? char.charCodeAt(0) : parseInt(hex, 16),
    ),
  );

const quote = (text: string) =>
  `"${[...new TextEncoder().encode(text)]
    .map((byte) => {
      const char = String.fromCharCode(byte);
      return /[ !#-[\]-~]/.test(char) ? char : `\\x${byte.toString(16).padStart(2, '0')}`;
    })
    .join('')}"`;

/** The store keeps decoded text, so the bytes in the expected state have to be decoded as well. */
const asDecoded = (canonical: string) =>
  canonical.replaceAll(/"([^"]*)"/g, (_, escaped: string) =>
    quote(new TextDecoder().decode(toBytes(escaped))),
  );

const whole = (value: number) => BigInt(value).toString();

function seconds(value: number): string {
  const size = Math.abs(value);
  const nanos = Math.floor((size - Math.floor(size)) * 1e9);
  return `${value < 0 ? '-' : ''}${whole(Math.floor(size))}.${String(nanos).padStart(9, '0')}`;
}

const flag = (value: boolean) => (value ? '1' : '0');

/** The same text as write_canonical() in collector/record/src/snapshot.cpp. */
function canonical(store: FsStore, coverage: Coverage, mounts: readonly Mount[]): string {
  const lines = [
    `coverage scanning=${flag(coverage.scanning)} unwatched=${String(coverage.unwatched)}`,
  ];
  for (const m of mounts) {
    lines.push(
      `mount ${String(m.id)} parent=${String(m.parent)} ${quote(m.point)} root=${quote(m.root)} ` +
        `type=${quote(m.fsType)} source=${quote(m.source)} options=${quote(m.options)} ` +
        `ro=${flag(m.readOnly)} fs_ro=${flag(m.fsReadOnly)} total=${whole(m.total)} ` +
        `free=${whole(m.free)} available=${whole(m.available)}`,
    );
  }
  const ids = [...store.ids.subarray(0, store.rowCount)];
  const alive = ids.filter((id, row) => store.indexOf(id) === row).sort((a, b) => a - b);
  for (const id of alive) {
    const row = store.indexOf(id) ?? 0;
    const value = (column: ArrayLike<number>) => column[row] ?? NaN;
    const target = store.targets.get(row);
    const caps = store.capabilities.get(row);
    lines.push(
      `${String(id)} parent=${String(value(store.parents))} kind=${String(value(store.kinds))} ` +
        `mode=${value(store.modes).toString(8)} attrs=${String(value(store.attrs))} ` +
        `uid=${String(value(store.uids))} gid=${String(value(store.gids))} ` +
        `links=${String(value(store.links))} size=${whole(value(store.sizes))} ` +
        `allocated=${whole(value(store.allocated))} mtime=${seconds(value(store.mtimes))} ` +
        `inode=${whole(value(store.inodes))} ${quote(store.names[row] ?? '')}` +
        (target === undefined ? '' : ` -> ${quote(target)}`) +
        (caps === undefined
          ? ''
          : ` caps=${caps.permitted.toString(16)}/${caps.inheritable.toString(16)}/` +
            `${flag(caps.effective)}/${String(caps.rootUid)}`),
    );
  }
  return `${lines.join('\n')}\n`;
}

it('replays a recording to the same state as the C++ reader', async () => {
  const bytes = new Uint8Array(await (await fetch(recording)).arrayBuffer());
  const [hello, ...frames] = messagesOf(bytes);
  expect(hello?.kind).toBe('hello');

  const store = new FsStore();
  const log = new ChangeLog(10);
  let coverage: Coverage = { scanning: true, unwatched: 0 };
  let mounts: readonly Mount[] = [];
  let inKeyframe = false;
  for (const frame of frames) {
    if (frame?.kind !== 'frame') {
      throw new Error('the recording contains something else than frames');
    }
    // The same steps as in main.ts.
    if (frame.flags & FrameFlags.Keyframe && !inKeyframe) {
      inKeyframe = true;
      store.clear();
    }
    log.apply(store, frame.fsCreates, frame.fsDeletes, 0);
    coverage = frame.coverage ?? coverage;
    mounts = frame.mounts ?? mounts;
    if (frame.flags & FrameFlags.KeyframeEnd) {
      inKeyframe = false;
    }
  }
  expect(frames.length).toBeGreaterThan(7);
  expect(canonical(store, coverage, mounts)).toBe(asDecoded(golden));
});
