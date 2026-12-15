/** Receives the stream, whatever it comes from. */
export interface StreamSink {
  onOpen(): void;
  onMessage(bytes: Uint8Array): void;
  onClose(reason: string): void;
}

/**
 * Where the stream comes from: the live server (WebSocketSource) or, from M2, a recording
 * (RecordingSource). Everything after the source is the same code, which is what makes replay
 * a first-class feature instead of a second app.
 */
export interface StreamSource {
  start(sink: StreamSink): void;
  stop(): void;
}
