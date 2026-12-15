import './style.css';

import { layoutCity, type CityLayout } from './layout/treemap';
import { takeToken } from './net/token';
import { WebSocketSource, webSocketUrl } from './net/websocket-source';
import { EntityKind } from './protocol/generated/procpolis/proto/entity-kind.js';
import { FrameFlags } from './protocol/generated/procpolis/proto/frame-flags.js';
import { SCHEMA_HASH } from './protocol/generated/schema-hash';
import { PROTOCOL_VERSION, readServerMessage, type ServerMessage } from './protocol/reader';
import { displayName } from './sanitize/name';
import { City } from './scene/city';
import { FsStore } from './store/fs-store';
import { StatusLine, Tooltip } from './ui/status';

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) {
    throw new Error(`index.html lacks #${id}`);
  }
  return found;
}

function formatSize(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit] ?? ''}`;
}

/** Two lines for the tooltip: what it is, then where it is. */
function describe(store: FsStore, layout: CityLayout | null, row: number): string {
  const detail =
    store.kinds[row] === EntityKind.Dir
      ? `${(layout?.entries[row] ?? 0).toLocaleString('en')} files and folders`
      : formatSize(store.sizes[row] ?? 0);
  const name = displayName(store.names[row] ?? '');
  return `${name}  ${detail}\n${displayName(store.pathOf(row), 200)}`;
}

function run(token: string, status: StatusLine): void {
  const canvas = element('city', HTMLCanvasElement);
  const tooltip = new Tooltip(element('tooltip', HTMLDivElement));
  const store = new FsStore();
  const city = new City(canvas, element('labels', HTMLDivElement));
  let layout: CityLayout | null = null;
  city.start();

  canvas.addEventListener('pointermove', (event) => {
    // No picking while a button is down: that is a camera move.
    const index = event.buttons === 0 ? city.pick(event.clientX, event.clientY) : null;
    const text = index === null ? null : describe(store, layout, index);
    tooltip.show(text, event.clientX, event.clientY);
  });

  const source = new WebSocketSource(webSocketUrl(window.location), token);
  let greeted = false;
  let inKeyframe = false;
  let dropped = 0;

  const handle = (message: ServerMessage): void => {
    switch (message.kind) {
      case 'hello':
        if (message.protocolVersion !== PROTOCOL_VERSION || message.schemaHash !== SCHEMA_HASH) {
          status.set('error', 'The server speaks another protocol version. Rebuild the web app.');
          source.stop();
          return;
        }
        greeted = true;
        status.set('info', 'Connected. Receiving the city…');
        return;
      case 'error':
        status.set('error', `The server refused: ${displayName(message.text)}`);
        return;
      case 'frame':
        if (!greeted) {
          return; // Frames only count after a matching Hello.
        }
        // A keyframe arrives in several chunks; only the first one starts from scratch.
        if (message.flags & FrameFlags.Keyframe && !inKeyframe) {
          inKeyframe = true;
          store.clear();
        }
        if (message.fsCreates !== null) {
          store.applyCreates(message.fsCreates);
        }
        if (message.flags & FrameFlags.KeyframeEnd) {
          inKeyframe = false;
          const start = performance.now();
          layout = layoutCity(store);
          const planned = performance.now();
          city.show(layout, store);
          console.info(
            `procpolis: layout ${(planned - start).toFixed(0)} ms, ` +
              `scene ${(performance.now() - planned).toFixed(0)} ms`,
          );
          status.set('ok', `${store.count.toLocaleString('en')} files and folders`);
        }
        return;
    }
  };

  source.start({
    onOpen: () => {
      status.set('info', 'Connected. Authenticating…');
    },
    onMessage: (bytes) => {
      const message = readServerMessage(bytes);
      if (message === null) {
        dropped += 1;
        console.warn(`procpolis: dropped a malformed message (${String(dropped)} so far)`);
        return;
      }
      handle(message);
    },
    onClose: (reason) => {
      status.set('error', `Disconnected: ${reason}`);
    },
  });
}

const status = new StatusLine(element('status', HTMLDivElement));
const token = takeToken(window.location, window.history, window.sessionStorage);
if (token === null) {
  status.set('error', 'No access token. Open the link that procpolis-server printed (…/#t=…).');
} else {
  run(token, status);
}
