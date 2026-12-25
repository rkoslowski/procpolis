import type { Recording } from '../protocol/recording';
import type { StreamSink, StreamSource } from './stream-source';

/** How often it looks what is due. */
const STEP_MS = 50;

/** Plays a recording as if it came from a server. */
export class RecordingSource implements StreamSource {
  /** So many seconds of the recording pass in one second. */
  speed = 1;
  /** Is called whenever the time or anything else about it has changed. */
  onStep: () => void = () => undefined;

  private sink: StreamSink | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private steppedAt = 0;
  /** The next part to send. */
  private next = 0;
  /** The tick of the state that whoever listens has. Null before the first. */
  private tick: bigint | null = null;
  private position = 0;
  /** Everything up to this time was sent. At the start, this is the end. */
  private sentTo = 0;

  constructor(private readonly recording: Recording) {}

  /** In milliseconds. */
  get length(): number {
    return this.recording.parts.at(-1)?.at ?? 0;
  }

  /** Where it is, in milliseconds from the start. */
  get at(): number {
    return this.position;
  }

  /** The date at which this was recorded, as in Date.now(). */
  get date(): number {
    const part = this.recording.parts[Math.max(0, this.next - 1)];
    return part === undefined ? 0 : part.date + Math.max(0, this.position - part.at);
  }

  get isPlaying(): boolean {
    return this.timer !== undefined;
  }

  /**
   * Sends the last state first, and waits for play() or seek() with the start. Whoever plans the city with it has room
   * for everything that comes later, and nothing has to move.
   */
  start(sink: StreamSink): void {
    this.sink = sink;
    sink.onOpen();
    sink.onMessage(this.recording.bytes.slice(0, this.recording.hello));
    this.goTo(this.length);
  }

  stop(): void {
    this.pause();
    this.sink = null;
  }

  play(): void {
    if (this.isPlaying) {
      return;
    }
    // Once more from the start, or for the first time.
    this.seek(this.position >= this.length ? 0 : this.position);
    this.steppedAt = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      this.position = Math.min(this.length, this.position + (now - this.steppedAt) * this.speed);
      this.steppedAt = now;
      this.sendUntil(this.position);
      if (this.position >= this.length) {
        this.pause();
      }
      this.onStep();
    }, STEP_MS);
    this.onStep();
  }

  pause(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.onStep();
  }

  /** Jumps to a time: to the last complete state before it, and from there on with all changes. */
  seek(milliseconds: number): void {
    this.position = Math.min(this.length, Math.max(0, milliseconds));
    this.goTo(this.position);
    this.onStep();
  }

  private goTo(wanted: number): void {
    const { parts } = this.recording;
    let from = 0;
    for (let i = 0, start = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part === undefined || part.at > wanted) {
        break;
      }
      if (part.isKeyframe && parts[i - 1]?.isKeyframe !== true) {
        start = i;
      }
      if (part.isEnd) {
        from = start;
      }
    }
    let isJump = false;
    // Forward it is enough to go on, if there is no complete state in between.
    if (this.tick === null || wanted < this.sentTo || from >= this.next) {
      isJump = this.tick !== null;
      if (isJump) {
        this.sink?.onJump();
      }
      this.tick = null;
      this.next = from;
    }
    this.sendUntil(wanted);
    if (isJump) {
      this.sink?.onArrival();
    }
  }

  private sendUntil(time: number): void {
    const { bytes, parts, begin } = this.recording;
    this.sentTo = time;
    for (;;) {
      const part = parts[this.next];
      // The first complete city is always sent, however long it took to read and to write.
      if (part === undefined || (part.at > time && this.tick !== null && this.next > begin)) {
        return;
      }
      this.next += 1;
      // In the middle, the full state says nothing new, except after a gap.
      if (part.isKeyframe && part.tick === this.tick) {
        continue;
      }
      this.sink?.onMessage(bytes.slice(part.from, part.to));
      if (!part.isKeyframe || part.isEnd) {
        this.tick = part.tick;
      }
    }
  }
}
