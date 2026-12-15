import './style.css';

import { CityLayout } from './layout/treemap';
import { takeToken } from './net/token';
import { WebSocketSource, webSocketUrl } from './net/websocket-source';
import { EntityKind } from './protocol/generated/procpolis/proto/entity-kind.js';
import { FrameFlags } from './protocol/generated/procpolis/proto/frame-flags.js';
import { SCHEMA_HASH } from './protocol/generated/schema-hash';
import {
  PROTOCOL_VERSION,
  readServerMessage,
  type Coverage,
  type ServerMessage,
} from './protocol/reader';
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

/** At most this share of the time goes into updating the city, so it stays smooth to look at. */
const UPDATE_SHARE = 0.25;
const STATUS_INTERVAL_MS = 500;

function describeCoverage({ scanning, unwatched }: Coverage): string {
  if (scanning) {
    return 'scanning…';
  }
  return unwatched === 0
    ? 'live'
    : `live, except for ${unwatched.toLocaleString('en')} folders (system limit reached)`;
}

/** Two lines for the tooltip: what it is, then where it is. */
function describe(store: FsStore, layout: CityLayout, row: number): string {
  const detail =
    store.kinds[row] === EntityKind.Dir
      ? `${(layout.entries[row] ?? 0).toLocaleString('en')} files and folders`
      : formatSize(store.sizes[row] ?? 0);
  const name = displayName(store.names[row] ?? '');
  return `${name}  ${detail}\n${displayName(store.pathOf(row), 200)}`;
}

function run(token: string, status: StatusLine): void {
  const canvas = element('city', HTMLCanvasElement);
  const tooltip = new Tooltip(element('tooltip', HTMLDivElement));
  const store = new FsStore();
  const city = new City(canvas, element('labels', HTMLDivElement));
  let layout = new CityLayout();
  let coverage: Coverage = { scanning: true, unwatched: 0 };
  let inKeyframe = true; // nothing to show before the first one is complete
  let connected = false;
  let updateDue = 0;
  let statusDue = 0;

  city.start((now) => {
    if (inKeyframe) {
      return;
    }
    if (now >= updateDue) {
      const touched = store.takeTouched();
      if (touched.length > 0) {
        const start = performance.now();
        const first = layout.side === 0;
        city.update(layout, store, layout.update(store, touched));
        if (!first && !coverage.scanning) {
          // Directories change with everything inside them; lighting them up would say nothing.
          const files = touched.filter((row) => store.kinds[row] === EntityKind.File);
          city.highlight(files, now);
        }
        const took = performance.now() - start;
        updateDue = now + took / UPDATE_SHARE;
        if (first) {
          console.info(`procpolis: the first layout took ${took.toFixed(0)} ms`);
        }
      }
    }
    if (connected && now >= statusDue) {
      const size = store.size.toLocaleString('en');
      status.set('ok', `${size} files and folders · ${describeCoverage(coverage)}`);
      statusDue = now + STATUS_INTERVAL_MS;
    }
  });

  canvas.addEventListener('pointermove', (event) => {
    // No picking while a button is down: that is a camera move.
    const index =
      event.buttons === 0 && !inKeyframe ? city.pick(event.clientX, event.clientY) : null;
    const text = index === null ? null : describe(store, layout, index);
    tooltip.show(text, event.clientX, event.clientY);
  });

  const source = new WebSocketSource(webSocketUrl(window.location), token);
  let greeted = false;
  let keyframeStarted = false;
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
        if (message.flags & FrameFlags.Keyframe && !keyframeStarted) {
          keyframeStarted = true;
          inKeyframe = true;
          store.clear();
          layout = new CityLayout();
        }
        if (message.fsDeletes !== null) {
          store.applyDeletes(message.fsDeletes); // first, so that new entities reuse the rows
        }
        if (message.fsCreates !== null) {
          store.applyCreates(message.fsCreates);
        }
        if (message.coverage !== null) {
          coverage = message.coverage;
        }
        if (message.flags & FrameFlags.KeyframeEnd) {
          keyframeStarted = false;
          inKeyframe = false;
          connected = true;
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
      connected = false;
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
