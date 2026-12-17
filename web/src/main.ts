import './style.css';

import { planQuarters } from './layout/civic';
import { placeQuarters, type CivicPlan } from './layout/civic-layout';
import { processOf, sortPeople } from './layout/people';
import { programOf, programSpot, type Registered } from './layout/registry';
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
import { City, type Spot } from './scene/city';
import { LENS_COLORS } from './scene/heat';
import { ChangeLog } from './store/changes';
import { FactStore } from './store/facts';
import { FsStore } from './store/fs-store';
import { LENSES, LensView, MOUNT_LENSES, runningLens } from './store/lens';
import { samePlaces, type Mount } from './store/mounts';
import { peopleLenses, PeopleView } from './store/people-lens';
import { ProcessStore } from './store/processes';
import {
  isFailure,
  programKey,
  ProgramStore,
  type ProgramKey,
  type Pulses,
} from './store/programs';
import { EntityList, type ListItem } from './ui/entity-list';
import { formatCount, formatSize, formatTime } from './ui/format';
import { inspect, Inspector } from './ui/inspector';
import { Legend } from './ui/lens-panel';
import { showMounts } from './ui/mount-panel';
import {
  describePlace,
  inspectPlace,
  lockedFile,
  neighbors,
  programFile,
  quarterList,
} from './ui/places';
import { busiest, inspectProcess, processName, relatives, summarize } from './ui/process';
import { describeStarts, inspectProgram, startedBy } from './ui/programs';
import { StatusLine, Tooltip } from './ui/status';

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) {
    throw new Error(`index.html lacks #${id}`);
  }
  return found;
}

/** At most this share of the time goes into updating the city, so it stays smooth to look at. */
const UPDATE_SHARE = 0.25;
/** How often the panels follow the city. */
const PANEL_INTERVAL_MS = 500;
const MAX_CHANGES = 12;
const MAX_MATCHES = 100;
const MAX_BUSY = 8;
/** As many buildings as the registry has room for. */
const MAX_PROGRAMS = 60;
/** The place for programs that have none of their own. */
const REGISTRY = 'quarter/Town hall/Registry';
/** A press that moves further than this is a drag, not a click. */
const CLICK_TOLERANCE_PX = 5;

function describeCoverage({ scanning, unwatched }: Coverage): string {
  if (scanning) {
    return 'scanning…';
  }
  return unwatched === 0
    ? 'live'
    : `live, except for ${formatCount(unwatched)} folders (system limit reached)`;
}

/** Two lines for the tooltip: what it is, then where it is. */
function describe(store: FsStore, layout: CityLayout, row: number): string {
  const detail =
    store.kinds[row] === EntityKind.Dir
      ? `${formatCount(layout.entries[row] ?? 0)} files and folders`
      : formatSize(store.sizes[row] ?? 0);
  const name = displayName(store.names[row] ?? '');
  return `${name}  ${detail}\n${displayName(store.pathOf(row), 200)}`;
}

function run(token: string, status: StatusLine): void {
  const canvas = element('city', HTMLCanvasElement);
  const tooltip = new Tooltip(element('tooltip', HTMLDivElement));
  const store = new FsStore();
  const city = new City(canvas, element('labels', HTMLDivElement));
  const log = new ChangeLog(MAX_CHANGES);
  let layout = new CityLayout();
  let mounts: readonly Mount[] = [];
  let coverage: Coverage = { scanning: true, unwatched: 0 };
  let inKeyframe = true; // nothing to show before the first one is complete
  let connected = false;
  let updateDue = 0;
  let panelsDue = 0;
  let placesDue = 0;
  const facts = new FactStore();
  const processes = new ProcessStore();
  const programs = new ProgramStore();
  /** What happened since the last picture: how often each program was started, and how it ended. */
  const begun = new Map<ProgramKey, number>();
  const ended = new Map<ProgramKey, 'endedWell' | 'failed'>();
  /** Whether there are new facts, or other people. */
  let placesChanged = false;
  /** Whether people use more or less than before. */
  let usageChanged = false;
  let plan: CivicPlan = { places: [], walls: [] };
  let crowd = sortPeople(processes, store);
  const findPlace = (id: string) => plan.places.find((place) => place.id === id);

  // A file by its ID, not by its row: that belongs to another file once this one is deleted.
  let selected: Spot | null = null;
  const rowOf = (id: number): number | null => store.indexOf(id) ?? null;
  const inspector = new Inspector(
    element('inspector', HTMLElement),
    element('inspector-title', HTMLElement),
    element('inspector-facts', HTMLElement),
  );
  /** What the inspector says about something, or null if it is gone. */
  const study = (
    id: Spot | null,
  ): { title: string; facts: [string, string][]; nearby: () => ListItem<Spot>[] } | null => {
    const process = processes.byId.get(processOf(id) ?? 0);
    if (process !== undefined) {
      return {
        title: processName(process),
        facts: inspectProcess(process, processes, facts),
        nearby: () => relatives(process, processes, store, facts),
      };
    }
    const place = typeof id === 'string' ? findPlace(id) : undefined;
    if (place !== undefined) {
      const people = (place.building ?? place.section)?.people ?? [];
      const key = programOf(place.id);
      const program = key === null ? undefined : programs.get(key);
      return {
        title: describePlace(place).name,
        facts: [
          ...inspectPlace(place, facts),
          ...(program === undefined ? [] : inspectProgram(program)),
        ],
        nearby: () => [
          ...(program === undefined ? [] : programFile(program, store)),
          ...(program === undefined ? [] : startedBy(program, processes)),
          ...lockedFile(place, store),
          ...neighbors(plan, place),
          ...busiest(people, processes, MAX_MATCHES),
        ],
      };
    }
    const row = typeof id === 'number' ? rowOf(id) : null;
    const program = typeof id === 'number' ? programs.get(id) : undefined;
    return row === null
      ? null
      : {
          title: displayName(store.names[row] ?? '', 120),
          facts: [
            ...inspect(store, layout, mounts, facts, row),
            ...(program === undefined ? [] : inspectProgram(program)),
          ],
          nearby: () => [
            ...(program === undefined ? [] : startedBy(program, processes)),
            ...busiest(crowd.atHome.get(row) ?? [], processes, MAX_MATCHES),
          ],
        };
  };
  const showSelected = (): void => {
    const found = study(selected);
    if (found === null) {
      selected = null;
      city.select(null);
      inspector.hide();
      return;
    }
    city.select(typeof selected === 'number' ? rowOf(selected) : selected);
    inspector.show(found.title, found.facts);
    if (!nearby.busy) {
      nearby.show(found.nearby());
    }
  };
  const select = (id: Spot | null): void => {
    selected = id;
    showSelected();
  };
  const goTo = (id: Spot): void => {
    const spot = typeof id === 'string' ? id : rowOf(id);
    if (spot !== null) {
      select(id);
      city.flyTo(spot);
    }
  };
  const nearby = new EntityList<Spot>(element('inspector-places', HTMLElement), goTo);
  const peopleList = new EntityList<string>(element('people', HTMLElement), goTo);
  const quarters = new EntityList<string>(element('quarters', HTMLElement), goTo);
  element('inspector-go', HTMLButtonElement).addEventListener('click', () => {
    if (selected !== null) {
      goTo(selected);
    }
  });
  element('inspector-close', HTMLButtonElement).addEventListener('click', () => {
    select(null);
  });

  const changeList = new EntityList(element('changes', HTMLElement), goTo);
  const matchList = new EntityList(element('matches', HTMLElement), goTo);
  const lensChoice = element('lens', HTMLSelectElement);
  const lenses = [runningLens(processes), ...LENSES];
  let lens: LensView | null = null;
  const legend = new Legend(element('legend', HTMLElement), LENS_COLORS, () => {
    showMatches();
  });
  const showMatches = (): void => {
    legend.refresh(lens);
    const rows = lens?.matches(legend.category, MAX_MATCHES) ?? [];
    matchList.show(
      rows.map((row): ListItem => ({
        id: store.ids[row] ?? null,
        name: displayName(store.names[row] ?? ''),
        detail: displayName(store.pathOf(row), 200),
      })),
    );
  };
  /** Applies the chosen lens to the store as it is now. */
  const openLens = (): void => {
    const { value } = lensChoice;
    const chosen =
      MOUNT_LENSES.find(({ label }) => label === value)?.create(store, mounts) ??
      lenses.find(({ label }) => label === value);
    lens = chosen === undefined ? null : new LensView(chosen, store);
    city.setLens(lens);
    legend.open(lens);
    showMatches();
  };
  lensChoice.add(new Option('File size'));
  for (const { label } of [...lenses, ...MOUNT_LENSES]) {
    lensChoice.add(new Option(label));
  }
  lensChoice.addEventListener('change', openLens);

  // The same for people.
  const peopleChoice = element('people-lens', HTMLSelectElement);
  const peopleLensList = peopleLenses(facts, processes);
  let peopleView: PeopleView | null = null;
  const peopleLegend = new Legend(element('people-legend', HTMLElement), LENS_COLORS, () => {
    showInhabitants();
  });
  const askPeople = (): void => {
    const lens = peopleLensList.find(({ label }) => label === peopleChoice.value);
    peopleView = lens === undefined ? null : new PeopleView(lens, processes);
  };
  const showInhabitants = (): void => {
    peopleLegend.refresh(peopleView);
    peopleList.show(
      peopleView === null
        ? busiest(processes.byId.keys(), processes, MAX_BUSY)
        : busiest(peopleView.members(peopleLegend.category), processes, MAX_MATCHES),
    );
  };
  peopleChoice.add(new Option('Load'));
  for (const { label } of peopleLensList) {
    peopleChoice.add(new Option(label));
  }
  peopleChoice.addEventListener('change', () => {
    askPeople();
    peopleLegend.open(peopleView);
    showInhabitants();
    usageChanged = true;
  });

  /** Returns whether anything is different. */
  const updateCity = (now: number): boolean => {
    const touched = store.takeTouched();
    if (touched.length === 0) {
      return false;
    }
    const start = performance.now();
    const first = layout.side === 0;
    city.update(layout, store, layout.update(store, touched));
    if (first) {
      openLens(); // every row is new
    } else if (lens !== null) {
      city.recolor(lens.update(touched));
    }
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
    return true;
  };

  /** Who was started in the last minute, with their names. */
  const register = (): Registered[] =>
    programs
      .busiest(performance.now() / 1000, MAX_PROGRAMS)
      .map(({ program: { key }, starts, failures }) => {
        const row = typeof key === 'number' ? rowOf(key) : null;
        const path = typeof key === 'string' ? key : row === null ? '' : store.pathOf(row);
        return { key, path, starts, failures };
      });

  const note = ({ starts, exits }: Pulses): void => {
    for (const start of starts) {
      const key = programKey(start);
      begun.set(key, (begun.get(key) ?? 0) + 1);
    }
    for (const exit of exits) {
      const key = programKey(exit);
      // If some went well and one failed, the failure is what matters.
      if (ended.get(key) !== 'failed') {
        ended.set(key, isFailure(exit) ? 'failed' : 'endedWell');
      }
    }
  };
  /** Shows what happened since the last picture. */
  const showLives = (now: number): void => {
    const rowsOf = (keys: Iterable<ProgramKey>): number[] =>
      [...keys].flatMap((key) => (typeof key === 'number' ? (rowOf(key) ?? []) : []));
    for (const [key, count] of begun) {
      const row = typeof key === 'number' ? rowOf(key) : null;
      city.strike([...(row === null ? [] : [row]), programSpot(key), REGISTRY], count, now);
    }
    city.highlight(rowsOf(begun.keys()), now, 'started');
    for (const glow of ['endedWell', 'failed'] as const) {
      const keys = [...ended].filter(([, how]) => how === glow).map(([key]) => key);
      city.highlight(rowsOf(keys), now, glow);
    }
    begun.clear();
    ended.clear();
  };

  const updatePlaces = (): void => {
    const start = performance.now();
    crowd = sortPeople(processes, store);
    plan = placeQuarters(planQuarters(facts, crowd, processes, register()));
    city.showPlaces(plan);
    const programs = processes.takeTouchedPrograms().flatMap((id) => rowOf(id) ?? []);
    if (lens !== null) {
      city.recolor(lens.update(programs));
    }
    if (!quarters.busy) {
      quarters.show(quarterList(plan));
    }
    const end = performance.now();
    placesDue = end + (end - start) / UPDATE_SHARE;
  };

  const updatePanels = (): void => {
    status.set(
      'ok',
      `${formatCount(store.size)} files and folders · ${describeCoverage(coverage)}`,
    );
    showSelected();
    element('people-title', HTMLElement).textContent =
      `Inhabitants (${formatCount(processes.byId.size)})`;
    element('starts', HTMLParagraphElement).textContent = describeStarts(
      programs,
      facts.number('lives', '', 'watched'),
    );
    if (!peopleList.busy) {
      showInhabitants();
    }
    if (lens !== null && !matchList.busy) {
      showMatches();
    }
    if (!changeList.busy) {
      changeList.show(
        log.recent.map(({ id, kind, path, at }) => ({
          id: kind === 'deleted' ? null : id,
          name: `${kind}: ${displayName(path.slice(path.lastIndexOf('/') + 1), 60)}`,
          detail: `${formatTime(at).slice(-8)}  ${displayName(path, 200)}`,
        })),
      );
    }
  };

  city.start((now) => {
    if (inKeyframe) {
      return;
    }
    const moved = now >= updateDue && updateCity(now);
    // In a build, somebody comes or goes in every frame.
    const replan = placesChanged && now >= placesDue;
    if (replan) {
      updatePlaces();
      askPeople();
      placesChanged = false;
    }
    if (moved || replan || usageChanged) {
      city.showPeople(crowd, processes, peopleView);
    }
    if (begun.size + ended.size > 0) {
      showLives(now);
    }
    usageChanged = false;
    if (connected && now >= panelsDue) {
      updatePanels();
      panelsDue = now + PANEL_INTERVAL_MS;
    }
  });

  canvas.addEventListener('pointermove', (event) => {
    // No picking while a button is down: that is a camera move.
    const spot =
      event.buttons === 0 && !inKeyframe ? city.pick(event.clientX, event.clientY) : null;
    const process = processes.byId.get(processOf(spot) ?? 0);
    let text: string | null = null;
    if (typeof spot === 'number') {
      text = describe(store, layout, spot);
    } else if (process !== undefined) {
      text = `${processName(process)}  ${summarize(process, processes)}\n${displayName(process.exe, 200)}`;
    } else if (spot !== null) {
      const place = findPlace(spot);
      const about = place === undefined ? null : describePlace(place);
      text = about === null ? null : `${about.name}  ${about.summary}\n${about.where}`;
    }
    tooltip.show(text, event.clientX, event.clientY);
  });
  canvas.addEventListener('pointerleave', () => {
    tooltip.show(null, 0, 0);
  });

  let pressed = { x: 0, y: 0 };
  canvas.addEventListener('pointerdown', (event) => {
    pressed = { x: event.clientX, y: event.clientY };
  });
  canvas.addEventListener('click', (event) => {
    const moved = Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y);
    if (!inKeyframe && moved <= CLICK_TOLERANCE_PX) {
      const spot = city.pick(event.clientX, event.clientY);
      select(typeof spot === 'number' ? (store.ids[spot] ?? null) : spot);
    }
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
          facts.clear();
          processes.clear();
          layout = new CityLayout();
        }
        if (message.facts.length > 0) {
          facts.apply(message.facts);
          placesChanged = true;
        }
        if (message.processes.length > 0 || message.processEnds !== null) {
          placesChanged = true;
        }
        usageChanged ||= message.usage !== null;
        if (message.pulses !== null) {
          programs.apply(message.pulses, performance.now() / 1000);
          note(message.pulses);
        }
        processes.apply(message.processes, message.usage, message.processEnds, message.activities);
        if (inKeyframe || coverage.scanning) {
          // Nothing is news yet.
          if (message.fsDeletes !== null) {
            store.applyDeletes(message.fsDeletes); // first, so that new entities reuse the rows
          }
          if (message.fsCreates !== null) {
            store.applyCreates(message.fsCreates);
          }
        } else {
          log.apply(store, message.fsCreates, message.fsDeletes, Date.now());
        }
        if (message.coverage !== null) {
          coverage = message.coverage;
        }
        if (message.mounts !== null) {
          const moved = !samePlaces(mounts, message.mounts);
          mounts = message.mounts;
          showMounts(element('mounts-title', HTMLElement), element('mounts', HTMLElement), mounts);
          if (moved && !inKeyframe && MOUNT_LENSES.some((l) => l.label === lensChoice.value)) {
            openLens();
          }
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
