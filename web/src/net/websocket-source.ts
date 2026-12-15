import { encodeAuth } from '../protocol/writer';
import type { StreamSink, StreamSource } from './stream-source';

/** ws://<host the page came from>/ws. In development Vite forwards it to the server. */
export function webSocketUrl(location: Pick<Location, 'protocol' | 'host'>): string {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${location.host}/ws`;
}

function describeClose(event: CloseEvent): string {
  switch (event.code) {
    case 1006:
      return 'connection lost (is procpolis-server running?)';
    case 1008:
      return 'refused by the server (wrong or expired token?)';
    case 1009:
      return 'a message was too large';
    default:
      // event.reason is text chosen by the other side: not shown.
      return `closed (code ${String(event.code)})`;
  }
}

/** The live stream: one WebSocket, authenticated by sending the token as the first message. */
export class WebSocketSource implements StreamSource {
  private socket: WebSocket | null = null;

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
        sink.onMessage(new Uint8Array(event.data));
      }
    });
    socket.addEventListener('close', (event) => {
      // After stop() the caller has shown its own reason, which this one would replace.
      if (this.socket === socket) {
        sink.onClose(describeClose(event));
      }
    });
    this.socket = socket;
  }

  stop(): void {
    this.socket?.close();
    this.socket = null;
  }
}
