import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import smallRecording from '../../../tests/fixtures/small.ppr?inline';
import { openRecording, type Part, type Recording } from '../protocol/recording';
import { readRecording } from './recording-file';
import { RecordingSource } from './recording-source';

const small = async () => new Uint8Array(await (await fetch(smallRecording)).arrayBuffer());

/** A recording with nothing in its messages but their number. 'K' is a full state, 'k' a part of one that goes on. */
function made(...frames: (readonly [at: number, tick: number, kind?: 'K' | 'k'])[]): Recording {
  return {
    bytes: Uint8Array.from([255, ...frames.keys()]),
    hello: 1,
    parts: frames.map(([at, tick, kind], i): Part => ({
      from: i + 1,
      to: i + 2,
      tick: BigInt(tick),
      at,
      date: 1_000_000 + at,
      isKeyframe: kind !== undefined,
      isEnd: kind === 'K',
      events: 0,
      crashes: 0,
    })),
    begin: frames.findIndex(([, , kind]) => kind === 'K'),
  };
}

function listen(source: RecordingSource) {
  const got: (number | string)[] = [];
  source.start({
    onOpen: () => got.push('open'),
    onMessage: ([number = -1]) => got.push(number),
    onJump: () => got.push('jump'),
    onArrival: () => got.push('there'),
    onClose: () => got.push('close'),
  });
  return { take: () => got.splice(0) };
}

describe('RecordingSource', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends each message when its time has come, and stops at the end', () => {
    const source = new RecordingSource(made([0, 1, 'k'], [20, 1, 'K'], [500, 2], [1000, 3]));
    const got = listen(source);
    source.play();
    expect(got.take()).toEqual(['open', 255, 0, 1, 2, 3, 'jump', 0, 1, 'there']);
    vi.advanceTimersByTime(400);
    expect(got.take()).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(got.take()).toEqual([2]);
    source.pause();
    vi.advanceTimersByTime(5000);
    expect(got.take()).toEqual([]);
    expect(source.date).toBe(1_000_600);
    source.speed = 4;
    source.play();
    vi.advanceTimersByTime(100);
    expect(got.take()).toEqual([3]);
    expect([source.isPlaying, source.at]).toEqual([false, 1000]);

    source.play(); // from the start
    expect(got.take()).toEqual(['jump', 0, 1, 'there']);
  });

  it('leaves out full states that say nothing new, but not after a gap', () => {
    const source = new RecordingSource(
      made([0, 1, 'K'], [100, 2], [200, 2, 'K'], [300, 3], [400, 9, 'k'], [400, 9, 'K'], [500, 10]),
    );
    const got = listen(source);
    source.play();
    got.take();
    vi.advanceTimersByTime(600);
    expect(got.take()).toEqual([1, 3, 4, 5, 6]);
  });

  it('sends the end first, as a complete state, so that the city has room for it', () => {
    const source = new RecordingSource(made([0, 1, 'K'], [100, 2], [200, 2, 'K'], [300, 3]));
    const got = listen(source);
    expect(got.take()).toEqual(['open', 255, 2, 3]);
    expect([source.at, source.isPlaying]).toEqual([0, false]);
    vi.advanceTimersByTime(1000);
    expect(got.take()).toEqual([]);
    source.seek(150); // somebody was faster than the city
    expect(got.take()).toEqual(['jump', 0, 1, 'there']);
    source.play();
    expect(got.take()).toEqual([]);
  });

  it('begins with the complete city, also after it was over', () => {
    const recording = { ...made([0, 1, 'K'], [300, 2], [600, 3], [900, 4]), begin: 2 };
    const source = new RecordingSource(recording);
    const got = listen(source);
    source.play();
    expect(got.take()).toEqual(['open', 255, 0, 1, 2, 3, 'jump', 0, 1, 2, 'there']);
    vi.advanceTimersByTime(1000);
    expect(got.take()).toEqual([3]);
    source.play();
    expect(got.take()).toEqual(['jump', 0, 1, 2, 'there']);
  });

  it('jumps to the full state before a time, and goes on from there', () => {
    const source = new RecordingSource(
      made([0, 1, 'K'], [100, 2], [200, 2, 'k'], [210, 2, 'K'], [300, 3], [400, 4], [500, 5]),
    );
    const got = listen(source);
    source.seek(0);
    got.take();
    source.seek(150); // no full state in between
    expect(got.take()).toEqual([1]);
    source.seek(420);
    expect(got.take()).toEqual(['jump', 2, 3, 4, 5, 'there']);
    source.seek(460);
    expect(got.take()).toEqual([]);
    source.seek(120);
    expect(got.take()).toEqual(['jump', 0, 1, 'there']);
    source.seek(205); // in the middle of a full state that says nothing new
    expect(got.take()).toEqual([]);
    source.seek(1e9);
    expect(got.take()).toEqual([4, 5, 6]);
    expect(source.at).toBe(500);
  });
});

describe('openRecording', () => {
  it('finds every message of a real one', async () => {
    const bytes = await small();
    const recording = openRecording(bytes);
    if (typeof recording === 'string') {
      throw new Error(recording);
    }
    expect(recording.parts.at(-1)?.to).toBe(bytes.length);
    expect(recording.parts[0]).toMatchObject({ from: recording.hello, at: 0, isKeyframe: true });
  });

  it('plays one that was cut off up to its last whole message', async () => {
    const bytes = await small();
    const whole = openRecording(bytes);
    const cut = openRecording(bytes.slice(0, -3));
    if (typeof whole === 'string' || typeof cut === 'string') {
      throw new Error('not a recording');
    }
    expect(cut.parts).toEqual(whole.parts.slice(0, -1));
  });

  it('says so when a file is something else, and never throws', async () => {
    for (const bytes of [
      new Uint8Array(0),
      new Uint8Array(4096),
      new TextEncoder().encode('x'.repeat(999)),
    ]) {
      expect(openRecording(bytes)).toContain('not a recording');
    }
    const bytes = await small();
    for (let i = 0; i < 3000; i++) {
      const broken = bytes.slice();
      broken[(i * 7919) % bytes.length] = (i * 31) % 256;
      expect(openRecording(broken)).toBeDefined();
    }
  });
});

describe('readRecording', () => {
  const pack = async (bytes: Uint8Array<ArrayBuffer>) =>
    new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).blob();

  it('unpacks what is compressed, and takes the rest as it is', async () => {
    const bytes = await small();
    expect(await readRecording(new Blob([bytes]))).toEqual(bytes);
    expect(await readRecording(await pack(bytes))).toEqual(bytes);
  });

  it('refuses what is damaged, or becomes too large', async () => {
    const packed = await pack(new Uint8Array(100_000));
    expect(packed.size).toBeLessThan(1000);
    await expect(readRecording(packed, 1000)).rejects.toThrow('too large');
    await expect(readRecording(packed.slice(0, 40))).rejects.toThrow();
  });
});
