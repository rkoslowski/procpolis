import { encodeAuth } from '../protocol/writer';
import type { StreamSink, StreamSource } from './stream-source';

/** ws://<host the page came from>/ws. In development Vite forwards it to the server. */
export function webSocketUrl(location: Pick<Location, 'protocol' | 'host'>): string {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${location.host}/ws`;
}

/** The server didn't accept the token (or anything else we sent). It won't the next time either. */
const REFUSED = 1008;
/** How long to wait before trying again, in milliseconds. Twice as long after each failure. */
const FIRST_WAIT = 500;
const LONGEST_WAIT = 8000;

function describeClose(event: CloseEvent): string {
  switch (event.code) {
    case REFUSED:
      // Each start of the server makes a new token.
      return 'This link no longer works, because the server was started again. Open the new link that it printed.';
    case 1006:
      return 'The connection is lost. Is the server still running?';
    case 1009:
      return 'The connection is lost: a message was too large.';
    default:
      // event.reason is text chosen by the other side: not shown.
      return `The connection is lost (code ${String(event.code)}).`;
  }
}

/**
 * The live stream: one WebSocket, authenticated by sending the token as the first message. It connects again by
 * itself, for example after the computer slept. That gives nothing away: once the server has ended, its token is
 * worthless, whoever answers on its port then (ADR 0006).
 */
export class WebSocketSource implements StreamSource {
  private socket: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private wait = FIRST_WAIT;

  constructor(
    private readonly url: string,
    private readonly token: string,
  ) {}

  start(sink: StreamSink): void {
    const socket = new WebSocket(this.url);
    socket.binaryType = 'arraybuffer';
    socket.addEventListener('open', () => {
      // slice(): send() wants a view on a plain ArrayBuffer of its own.
      socket.send(encodeAuth(this.token).slice());
      sink.onOpen();
    });
    socket.addEventListener('message', (event: MessageEvent<unknown>) => {
      // The server sends binary frames only; anything else is ignored.
      if (event.data instanceof ArrayBuffer) {
        this.wait = FIRST_WAIT; // only now it works: a refused connection opens, too
        sink.onMessage(new Uint8Array(event.data));
      }
    });
    socket.addEventListener('close', (event) => {
      // After stop() the caller has shown its own reason, which this one would replace.
      if (this.socket !== socket) {
        return;
      }
      const isFinal = event.code === REFUSED;
      if (!isFinal) {
        this.timer = setTimeout(() => {
          this.start(sink);
        }, this.wait);
        this.wait = Math.min(2 * this.wait, LONGEST_WAIT);
      }
      sink.onClose(describeClose(event), isFinal);
    });
    this.socket = socket;
  }

  stop(): void {
    clearTimeout(this.timer);
    const { socket } = this;
    this.socket = null; // first, so that its end isn't taken for a broken connection
    socket?.close();
  }
}
