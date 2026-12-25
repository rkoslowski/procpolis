/** Receives the stream, whatever it comes from. */
export interface StreamSink {
  onOpen(): void;
  onMessage(bytes: Uint8Array): void;
  /** What follows is from another time: a complete city, and what happened before is not history any more. */
  onJump(): void;
  /** The jump is over: all of the other time has been sent. */
  onArrival(): void;
  /** `isFinal`: the source gives up. Otherwise it tries again, and onOpen() follows once that works. */
  onClose(reason: string, isFinal: boolean): void;
}

/**
 * Where the stream comes from: the live server (WebSocketSource) or a recording
 * (RecordingSource). Everything after the source is the same code, which is what makes replay
 * a first-class feature instead of a second app.
 */
export interface StreamSource {
  start(sink: StreamSink): void;
  stop(): void;
}
