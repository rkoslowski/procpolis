import { Builder } from 'flatbuffers';
import { expect, it } from 'vitest';

import { Body } from './generated/procpolis/proto/body.js';
import { FrameFlags } from './generated/procpolis/proto/frame-flags.js';
import { Frame } from './generated/procpolis/proto/frame.js';
import { FsCoverage } from './generated/procpolis/proto/fs-coverage.js';
import { Hello } from './generated/procpolis/proto/hello.js';
import { Message } from './generated/procpolis/proto/message.js';
import { ProcessExit } from './generated/procpolis/proto/process-exit.js';
import { ProgramStart } from './generated/procpolis/proto/program-start.js';
import { Pulses } from './generated/procpolis/proto/pulses.js';
import { SignalCause } from './generated/procpolis/proto/signal-cause.js';
import { SignalSent } from './generated/procpolis/proto/signal-sent.js';
import { openRecording, type Recording } from './recording';
import { PROTOCOL_VERSION } from './reader';

function message(type: Body, body: (builder: Builder) => number): Uint8Array {
  const builder = new Builder(256);
  const made = body(builder);
  Message.startMessage(builder);
  Message.addBodyType(builder, type);
  Message.addBody(builder, made);
  Message.finishSizePrefixedMessageBuffer(builder, Message.endMessage(builder));
  // Every message of a recording is a multiple of 8 bytes long, padded at its end.
  const bytes = builder.asUint8Array();
  const padded = new Uint8Array(Math.ceil(bytes.length / 8) * 8);
  padded.set(bytes);
  new DataView(padded.buffer).setUint32(0, padded.length - 4, true);
  return padded;
}

const hello = message(Body.Hello, (builder) => {
  Hello.startHello(builder);
  Hello.addProtocolVersion(builder, PROTOCOL_VERSION);
  return Hello.endHello(builder);
});

/** A frame in which so many programs started, and others ended or got a signal. */
const frame = (
  tick: number,
  flags = 0,
  starts = 0,
  statuses: number[] = [],
  causes: SignalCause[] = [],
) =>
  message(Body.Frame, (builder) => {
    const begun = Array.from({ length: starts }, () => {
      ProgramStart.startProgramStart(builder);
      return ProgramStart.endProgramStart(builder);
    });
    const ended = statuses.map((status) => {
      ProcessExit.startProcessExit(builder);
      ProcessExit.addStatus(builder, status);
      return ProcessExit.endProcessExit(builder);
    });
    const sent = causes.map((cause) => {
      SignalSent.startSignalSent(builder);
      SignalSent.addCause(builder, cause);
      return SignalSent.endSignalSent(builder);
    });
    const lists = [
      Pulses.createStartsVector(builder, begun),
      Pulses.createExitsVector(builder, ended),
      Pulses.createSignalsVector(builder, sent),
    ] as const;
    Pulses.startPulses(builder);
    Pulses.addStarts(builder, lists[0]);
    Pulses.addExits(builder, lists[1]);
    Pulses.addSignals(builder, lists[2]);
    const pulses = Pulses.endPulses(builder);
    Frame.startFrame(builder);
    Frame.addTick(builder, BigInt(tick));
    Frame.addMonoNs(builder, BigInt(tick) * 1_000_000_000n);
    Frame.addFlags(builder, flags);
    Frame.addPulses(builder, pulses);
    return Frame.endFrame(builder);
  });

function opened(messages: readonly Uint8Array[]): Recording {
  const bytes = new Uint8Array(messages.reduce((sum, { length }) => sum + length, 0));
  messages.reduce((at, one) => (bytes.set(one, at), at + one.length), 0);
  const recording = openRecording(bytes);
  if (typeof recording === 'string') {
    throw new Error(recording);
  }
  return recording;
}

it('counts what happened in each frame of a recording', () => {
  const messages = [
    hello,
    frame(1, FrameFlags.Keyframe | FrameFlags.KeyframeEnd),
    frame(2, 0, 3),
    // grep that found nothing, Ctrl+C, a wrong pointer, and an assertion with a core dump.
    frame(3, 0, 0, [1 << 8, 2, 11, 128 + 6]),
    frame(4, 0, 0, [], [SignalCause.Process, SignalCause.OutOfMemory]),
  ];
  const recording = opened(messages);
  expect(recording.parts.map(({ events, crashes }) => [events, crashes])).toEqual([
    [0, 0],
    [3, 0],
    [0, 2],
    [0, 1],
  ]);
});

it('begins once all files have been read', () => {
  const reading = (tick: number, flags: number, scanning?: boolean) =>
    message(Body.Frame, (builder) => {
      let coverage = 0;
      if (scanning !== undefined) {
        FsCoverage.startFsCoverage(builder);
        FsCoverage.addScanning(builder, scanning);
        coverage = FsCoverage.endFsCoverage(builder);
      }
      Frame.startFrame(builder);
      Frame.addTick(builder, BigInt(tick));
      Frame.addMonoNs(builder, BigInt(tick) * 1_000_000_000n);
      Frame.addFlags(builder, flags);
      Frame.addFsCoverage(builder, coverage);
      return Frame.endFrame(builder);
    });
  const whole = FrameFlags.Keyframe | FrameFlags.KeyframeEnd;
  const first = [hello, reading(1, whole, true), reading(2, 0)];
  expect(opened([...first, reading(3, 0, false), reading(4, 0)]).begin).toBe(2);
  expect(opened([hello, reading(1, whole, false), reading(2, 0)]).begin).toBe(0);
  expect(opened(first).begin).toBe(0); // stopped before that
});
