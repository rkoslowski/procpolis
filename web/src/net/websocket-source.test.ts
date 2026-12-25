import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WebSocketSource } from './websocket-source';

/** A socket on which the test decides what happens. */
class FakeSocket extends EventTarget {
  static made: FakeSocket[] = [];
  sent = 0;
  isClosed = false;

  constructor(readonly url: string) {
    super();
    FakeSocket.made.push(this);
  }

  send(): void {
    this.sent += 1;
  }

  close(): void {
    this.isClosed = true;
    this.end(1000);
  }

  open(): void {
    this.dispatchEvent(new Event('open'));
  }

  say(): void {
    this.dispatchEvent(new MessageEvent('message', { data: new ArrayBuffer(4) }));
  }

  end(code: number): void {
    this.dispatchEvent(Object.assign(new Event('close'), { code }));
  }
}

const sockets = FakeSocket.made;
const last = (): FakeSocket => {
  const socket = sockets.at(-1);
  if (socket === undefined) {
    throw new Error('no socket');
  }
  return socket;
};

function connect() {
  const closed: { reason: string; isFinal: boolean }[] = [];
  const sink = {
    onOpen: vi.fn(),
    onMessage: vi.fn(),
    onJump: vi.fn(),
    onArrival: vi.fn(),
    onClose: (reason: string, isFinal: boolean) => {
      closed.push({ reason, isFinal });
    },
  };
  const source = new WebSocketSource('ws://127.0.0.1:1/ws', 'a'.repeat(64));
  source.start(sink);
  return { source, sink, closed };
}

describe('WebSocketSource', () => {
  beforeEach(() => {
    sockets.length = 0;
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('connects again and says who it is, when the connection breaks', () => {
    const { sink, closed } = connect();
    last().open();
    last().say();
    last().end(1006);
    expect(closed).toMatchObject([{ isFinal: false }]);
    expect(sockets).toHaveLength(1);

    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(2);
    last().open();
    expect(last().sent).toBe(1);
    expect(sink.onOpen).toHaveBeenCalledTimes(2);
  });

  it('waits longer after each failure, but never longer than 8 seconds', () => {
    connect();
    const waits: number[] = [];
    for (let i = 0; i < 7; i++) {
      const before = sockets.length;
      last().end(1006);
      let wait = 0;
      while (sockets.length === before) {
        vi.advanceTimersByTime(100);
        wait += 100;
      }
      waits.push(wait);
    }
    expect(waits).toEqual([500, 1000, 2000, 4000, 8000, 8000, 8000]);

    // Once it worked, it starts over.
    last().open();
    last().say();
    last().end(1006);
    const before = sockets.length;
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(before + 1);
  });

  it('gives up when the server refuses the token', () => {
    const { closed } = connect();
    last().open();
    last().say(); // the server says why, before it hangs up
    last().end(1008);
    expect(closed).toMatchObject([{ isFinal: true }]);
    expect(closed[0]?.reason).toContain('Open the new link');
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
  });

  it('stays closed after stop(), also while it waits', () => {
    const first = connect();
    first.source.stop();
    expect(last().isClosed).toBe(true);
    expect(first.closed).toEqual([]);

    const second = connect();
    last().end(1006);
    second.source.stop();
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(2);
  });
});
