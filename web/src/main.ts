import './style.css';

import { planQuarters } from './layout/civic';
import { AccessStore } from './store/accesses';
import { DenialStore } from './store/denials';
import { SignalCause, SignalStore } from './store/signals';
import { describeVictims, inspectFilesInUse, inspectSignals, inspectUsers } from './ui/events';
import { placeQuarters, type CivicPlan } from './layout/civic-layout';
import type { CityLayout } from './layout/districts';
import { homeOf, processOf, sortPeople } from './layout/people';
import { roadsFrom, type Road } from './layout/roads';
import { programOf, type Registered } from './layout/registry';
import type { Terrain } from './layout/terrain';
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
import { hotplugs } from './store/hotplug';
import { LENSES, LensView, MOUNT_LENSES, runningLens } from './store/lens';
import { samePlaces, type Mount } from './store/mounts';
import { peopleLenses, PeopleView } from './store/people-lens';
import { ProcessStore } from './store/processes';
import { SocketStore } from './store/sockets';
import {
  isFailure,
  programKey,
  ProgramStore,
  type ProgramKey,
  type Pulses,
} from './store/programs';
import { Clock } from './ui/clock';
import { EntityList, type ListItem } from './ui/entity-list';
import { formatCount, formatSize, formatTime } from './ui/format';
import { inspect, Inspector } from './ui/inspector';
import { Legend } from './ui/lens-panel';
import { showMounts } from './ui/mount-panel';
import { describePlace, inspectPlace, neighbors, programFile, quarterList } from './ui/places';
import {
  busiest,
  inspectProcess,
  libraryUsers,
  processName,
  relatives,
  summarize,
} from './ui/process';
import { describeStarts, inspectProgram, startedBy } from './ui/programs';
import { showRoads } from './ui/road-legend';
import { StatusLine, Tooltip } from './ui/status';
import { Updater } from './updater';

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
/** How often all files are sorted again by the chosen lens: those changed lately get older. */
const LENS_INTERVAL_MS = 60_000;
const MAX_CHANGES = 12;
const MAX_MATCHES = 100;
const MAX_BUSY = 8;
/** As many buildings as the registry has room for. */
const MAX_PROGRAMS = 60;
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
  const clock = new Clock(
    element('hour', HTMLInputElement),
    element('hour-text', HTMLOutputElement),
    element('hour-now', HTMLInputElement),
    (hour) => {
      city.setHour(hour);
    },
  );
  const log = new ChangeLog(MAX_CHANGES);
  const updater = new Updater(store, city);
  let mounts: readonly Mount[] = [];
  let coverage: Coverage = { scanning: true, unwatched: 0 };
  let inKeyframe = true; // nothing to show before the first one is complete
  let connected = false;
  let panelsDue = 0;
  let placesDue = 0;
  /** The land on which the landmarks stand. */
  let terrain: Terrain | null = null;
  const facts = new FactStore();
  const processes = new ProcessStore();
  const sockets = new SocketStore();
  const programs = new ProgramStore();
  const denials = new DenialStore();
  const signals = new SignalStore();
  const accesses = new AccessStore();
  /** What happened since the last picture: which programs were started, and which failed. */
  const begun = new Set<ProgramKey>();
  const failed = new Set<ProgramKey>();
  /** The files that were written to. */
  const written = new Set<number>();
  /** When the latest device came or went that the city has shown. Null: nothing is news yet. */
  let hotplugShown: number | null = null;
  /** Whether there are new facts, or other people. */
  let placesChanged = false;
  let plan: CivicPlan = { places: [], pieces: [] };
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
  const seconds = (): number => performance.now() / 1000;
  /** What the inspector says about something, or null if it is gone. */
  const study = (
    id: Spot | null,
  ): { title: string; facts: [string, string][]; nearby: () => ListItem<Spot>[] } | null => {
    const process = processes.byId.get(processOf(id) ?? 0);
    if (process !== undefined) {
      return {
        title: processName(process),
        facts: [
          ...inspectProcess(process, processes, facts, sockets, seconds()),
          ...inspectFilesInUse(accesses.ofProcess(process.id, seconds()), store),
          ...inspectSignals(signals.of(process.id), seconds()),
        ],
        nearby: () => relatives(process, processes, store, facts),
      };
    }
    const place = typeof id === 'string' ? findPlace(id) : undefined;
    if (place !== undefined) {
      const people = place.building?.people ?? [];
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
          ...neighbors(plan, place),
          ...busiest(people, processes, MAX_MATCHES),
        ],
      };
    }
    const row = typeof id === 'number' ? rowOf(id) : null;
    const program = typeof id === 'number' ? programs.get(id) : undefined;
    const victims = typeof id === 'number' ? signals.victimsOf(id) : [];
    return row === null
      ? null
      : {
          title: displayName(store.names[row] ?? '', 120),
          facts: [
            ...inspect(store, updater.layout, mounts, facts, row),
            ...inspectUsers(accesses.ofFile(store.ids[row] ?? 0, seconds()), processes),
            ...(victims.length === 0
              ? []
              : [
                  ['Ended for lack of memory', describeVictims(victims, seconds())] as [
                    string,
                    string,
                  ],
                ]),
            ...(program === undefined ? [] : inspectProgram(program)),
          ],
          nearby: () => [
            ...(program === undefined ? [] : startedBy(program, processes)),
            ...busiest(crowd.get(row) ?? [], processes, MAX_MATCHES),
            ...libraryUsers(store.ids[row] ?? 0, processes, MAX_MATCHES),
          ],
        };
  };
  /** Where something is in the city. A process is where its program is. */
  const whereIs = (id: Spot | null): Spot | null => {
    const process = processes.byId.get(processOf(id) ?? 0);
    if (process !== undefined) {
      return homeOf(process, store);
    }
    return typeof id === 'number' ? rowOf(id) : id;
  };
  const roadsOfSelected = (): Road[] => {
    const home = whereIs(selected);
    if (home === null || selected === null) {
      return [];
    }
    const process = processOf(selected);
    const people =
      process !== null
        ? [process]
        : ((typeof home === 'string' ? findPlace(home)?.building?.people : crowd.get(home)) ?? []);
    return roadsFrom({ home, people }, processes, store, sockets, seconds());
  };
  const showSelected = (): void => {
    const found = study(selected);
    if (found === null) {
      selected = null;
      city.select(null);
      inspector.hide();
      city.showRoads([]);
      return;
    }
    city.select(whereIs(selected), processOf(selected) !== null);
    inspector.show(found.title, found.facts);
    const roads = roadsOfSelected();
    city.showRoads(roads);
    showRoads(element('inspector-roads', HTMLElement), roads);
    if (!nearby.busy) {
      nearby.show(found.nearby());
    }
  };
  const select = (id: Spot | null): void => {
    selected = id;
    showSelected();
  };
  const goTo = (id: Spot): void => {
    const spot = whereIs(id);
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
  /** When time alone may have put files into another category. */
  let lensDue = 0;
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
    lensDue = performance.now() + LENS_INTERVAL_MS;
    city.setLens(lens);
    legend.open(lens);
    showMatches();
  };
  lensChoice.add(new Option('Normal'));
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
  });

  const updateCity = (now: number): void => {
    const news = updater.step(now);
    if (news === null) {
      return;
    }
    const { rows, isFirst } = news;
    if (updater.layout.terrain !== terrain) {
      // A new city has other places for the landmarks.
      terrain = updater.layout.terrain;
      placesChanged = true;
      placesDue = 0;
    }
    if (lens !== null && isFirst) {
      openLens(); // every row is new
    } else if (lens !== null) {
      city.recolor(lens.update(rows));
    }
    if (!isFirst && !coverage.scanning) {
      // Directories change with everything inside them; lighting them up would say nothing.
      const files = rows.filter((row) => store.kinds[row] === EntityKind.File);
      city.highlight(files, 'changed');
    }
  };

  /** Who was started in the last minute, with their names. */
  const register = (): Registered[] =>
    programs.busiest(seconds(), MAX_PROGRAMS).map(({ program: { key }, starts, failures }) => {
      const row = typeof key === 'number' ? rowOf(key) : null;
      const path = typeof key === 'string' ? key : row === null ? '' : store.pathOf(row);
      return { key, path, starts, failures };
    });

  const note = ({ starts, exits, signals: sent, accesses: uses }: Pulses): void => {
    for (const { program, cause } of sent) {
      if (cause === SignalCause.OutOfMemory && program !== 0) {
        failed.add(program);
      }
    }
    for (const use of uses) {
      if (use.written) {
        written.add(use.file);
      }
    }
    for (const start of starts) {
      begun.add(programKey(start));
    }
    for (const exit of exits) {
      if (isFailure(exit) || signals.isVictim(exit.process)) {
        failed.add(programKey(exit));
      }
    }
  };
  /** Shows what happened since the last picture. */
  const showLives = (): void => {
    const rowsOf = (keys: Iterable<ProgramKey>): number[] =>
      [...keys].flatMap((key) => (typeof key === 'number' ? (rowOf(key) ?? []) : []));
    // In this order, so that what matters most is what one sees.
    city.highlight(rowsOf(written), 'changed');
    city.highlight(rowsOf(begun), 'started');
    city.highlight(rowsOf(failed), 'failed');
    written.clear();
    begun.clear();
    failed.clear();
  };

  /** Lights up the devices that came or went since the last time. */
  const showHotplugs = (): void => {
    const all = hotplugs(facts);
    const news = all.filter(({ at }) => at > (hotplugShown ?? Infinity));
    for (const { id, vanished } of news) {
      city.highlightPlace(id, vanished ? 'changed' : 'started');
    }
    hotplugShown = Math.max(hotplugShown ?? 0, ...all.map(({ at }) => at));
  };

  const loadOf = (people: readonly number[]): number =>
    people.reduce((sum, id) => sum + (processes.load(id) ?? 0), 0);
  const updatePlaces = (): void => {
    const start = performance.now();
    crowd = sortPeople(processes, store);
    city.showPeople(
      new Map(
        [...crowd].flatMap(([home, people]) =>
          typeof home === 'number'
            ? [[home, { count: people.length, load: loadOf(people) }] as const]
            : [],
        ),
      ),
    );
    const { plots } = updater.layout.terrain;
    plan = placeQuarters(
      planQuarters(
        facts,
        crowd,
        processes,
        register(),
        sockets,
        denials.list(),
        mounts,
        signals.victims,
        seconds(),
      ),
      plots,
    );
    city.showPlaces(plan, plots);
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
    updateCity(now);
    // In a build, somebody comes or goes in every frame.
    if (placesChanged && now >= placesDue) {
      updatePlaces();
      showHotplugs();
      askPeople();
      placesChanged = false;
    }
    if (begun.size + failed.size + written.size > 0) {
      showLives();
    }
    if (lens !== null && now >= lensDue) {
      city.recolor(lens.update(Array.from({ length: store.rowCount - 1 }, (_, i) => i + 1)));
      lensDue = now + LENS_INTERVAL_MS;
    }
    if (connected && now >= panelsDue) {
      updatePanels();
      clock.refresh();
      panelsDue = now + PANEL_INTERVAL_MS;
    }
  });

  canvas.addEventListener('pointermove', (event) => {
    // No picking while a button is down: that is a camera move.
    const spot =
      event.buttons === 0 && !inKeyframe ? city.pick(event.clientX, event.clientY) : null;
    let text: string | null = null;
    if (typeof spot === 'number') {
      text = describe(store, updater.layout, spot);
    } else if (spot !== null) {
      const process = processes.byId.get(processOf(spot) ?? 0);
      const place = findPlace(spot);
      const about = place === undefined ? null : describePlace(place);
      text = about === null ? null : `${about.name}  ${about.summary}\n${about.where}`;
      if (process !== undefined) {
        text = `${processName(process)}\n${summarize(process, processes)}`;
      }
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
          hotplugShown = null;
          processes.clear();
          sockets.clear();
          updater.reset();
        }
        if (message.facts.length > 0) {
          facts.apply(message.facts);
          placesChanged = true;
        }
        if (message.processes.length > 0 || message.processEnds !== null) {
          placesChanged = true;
        }
        if (message.pulses !== null) {
          programs.apply(message.pulses, seconds());
          signals.apply(message.pulses.signals, seconds());
          accesses.apply(message.pulses.accesses, seconds());
          note(message.pulses);
          if (message.pulses.denials.length > 0) {
            denials.apply(message.pulses.denials, seconds());
            placesChanged = true;
          }
        }
        signals.forget(message.processEnds);
        processes.apply(message.processes, message.usage, message.processEnds, message.activities);
        if (message.sockets.length > 0 || message.socketEnds !== null) {
          sockets.apply(message.sockets, message.socketEnds, seconds());
          placesChanged = true;
        }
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
          if (coverage.scanning && !message.coverage.scanning) {
            updater.tidy(); // while files kept coming, each went where there was room
          }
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
