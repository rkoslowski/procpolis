import { ByteBuffer, SIZE_PREFIX_LENGTH } from 'flatbuffers';

import { Body } from './generated/procpolis/proto/body.js';
import { FrameFlags } from './generated/procpolis/proto/frame-flags.js';
import { Frame } from './generated/procpolis/proto/frame.js';
import { Hello } from './generated/procpolis/proto/hello.js';
import { Message } from './generated/procpolis/proto/message.js';
import { SignalCause } from './generated/procpolis/proto/signal-cause.js';
import { hasIdentifier, MAX_MESSAGE_BYTES, PROTOCOL_VERSION } from './reader';

// A recording holds the messages that a client receives, one after the other (ADR 0014). This finds where each one
// begins, when it was sent, and how much happened, without decoding the rest.

/** Every message is a multiple of this long. */
const ALIGNMENT = 8;

/** One frame of a recording. */
export interface Part {
  /** Where its message is in the file. */
  readonly from: number;
  readonly to: number;
  readonly tick: bigint;
  /** Milliseconds since the first frame. */
  readonly at: number;
  /** The date, in milliseconds as in Date.now(). */
  readonly date: number;
  /** Whether it is a part of the full state, and the last one. */
  readonly isKeyframe: boolean;
  readonly isEnd: boolean;
  /** How many programs were started and files changed. */
  readonly events: number;
  /** How many programs crashed, or were ended because memory ran out. */
  readonly crashes: number;
}

export interface Recording {
  readonly bytes: Uint8Array;
  /** Up to here goes the greeting. */
  readonly hello: number;
  /** Begins with a complete keyframe. */
  readonly parts: readonly Part[];
  /** The part after which the city is there: all files have been read for the first time. */
  readonly begin: number;
}

/** Signals that end a program because of a mistake in it: ILL, TRAP, ABRT, BUS, FPE, SEGV and SYS. */
const MISTAKES = new Set([4, 5, 6, 7, 8, 11, 31]);
/** No frame has more, whatever the file says. */
const MOST = 10_000;

/** What happened in a frame. */
function countsOf(frame: Frame): { events: number; crashes: number } {
  const pulses = frame.pulses();
  let events =
    Math.min(MOST, frame.fsCreates()?.idsLength() ?? 0) + Math.min(MOST, frame.fsDeletesLength());
  let crashes = 0;
  if (pulses !== null) {
    events += Math.min(MOST, pulses.startsLength());
    for (let i = 0; i < Math.min(MOST, pulses.exitsLength()); i++) {
      crashes += MISTAKES.has((pulses.exits(i)?.status() ?? 0) & 0x7f) ? 1 : 0;
    }
    for (let i = 0; i < Math.min(MOST, pulses.signalsLength()); i++) {
      crashes += pulses.signals(i)?.cause() === SignalCause.OutOfMemory ? 1 : 0;
    }
  }
  return { events, crashes };
}

const milliseconds = (nanoseconds: bigint): number => Number(nanoseconds / 1000n) / 1000;

/** Reads where everything is. Returns what is wrong, in words, if it can't be played. */
export function openRecording(bytes: Uint8Array): Recording | string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: Part[] = [];
  let hello = 0;
  let first = 0n;
  let begin = -1;
  let isScanning = false;
  for (let from = 0; from + SIZE_PREFIX_LENGTH <= bytes.length;) {
    const size = SIZE_PREFIX_LENGTH + view.getUint32(from, true);
    const to = from + size;
    if (to > bytes.length || size > MAX_MESSAGE_BYTES || size % ALIGNMENT !== 0) {
      break; // whoever recorded this was interrupted. What came before is complete.
    }
    const message = bytes.subarray(from, to);
    if (!hasIdentifier(message)) {
      break;
    }
    try {
      const root = Message.getSizePrefixedRootAsMessage(new ByteBuffer(message));
      if (from === 0) {
        const greeting = root.bodyType() === Body.Hello ? (root.body(new Hello()) as Hello) : null;
        if (greeting === null) {
          break;
        }
        // The schema may be an older one: it only ever grows.
        if (greeting.protocolVersion() !== PROTOCOL_VERSION) {
          return 'This recording was made with another version of the protocol.';
        }
        hello = to;
      } else {
        const frame = root.bodyType() === Body.Frame ? (root.body(new Frame()) as Frame) : null;
        if (frame === null) {
          break;
        }
        const time = frame.monoNs();
        first ||= time;
        const flags = frame.flags();
        parts.push({
          from,
          to,
          tick: frame.tick(),
          // Never back, whatever the file says.
          at: Math.max(parts.at(-1)?.at ?? 0, milliseconds(time - first)),
          date: milliseconds(frame.wallNs()),
          isKeyframe: (flags & FrameFlags.Keyframe) !== 0,
          isEnd: (flags & FrameFlags.KeyframeEnd) !== 0,
          ...countsOf(frame),
        });
        isScanning = frame.fsCoverage()?.scanning() ?? isScanning;
        if (begin < 0 && !isScanning && parts.some(({ isEnd }) => isEnd)) {
          begin = parts.length - 1;
        }
      }
    } catch {
      break;
    }
    from = to;
  }
  const end = parts.findIndex(({ isEnd }) => isEnd);
  if (hello === 0 || end < 0 || !parts.slice(0, end + 1).every(({ isKeyframe }) => isKeyframe)) {
    return 'This file is not a recording of Procpolis, or it ends before the first complete city.';
  }
  // Whoever stopped it before that gets to see how the files come in.
  return { bytes, hello, parts, begin: Math.max(begin, end) };
}
