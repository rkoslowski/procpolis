import { Vector3 } from 'three';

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
import { trainsFor } from './layout/ringbahn';
import { programOf, type Registered } from './layout/registry';
import type { Terrain } from './layout/terrain';
import { proceed, type Work } from './layout/work';
import { takeToken } from './net/token';
import { readRecording } from './net/recording-file';
import { RecordingSource } from './net/recording-source';
import type { StreamSource } from './net/stream-source';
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
import { openRecording, type Recording } from './protocol/recording';
import { displayName } from './sanitize/name';
import { City, type Spot } from './scene/city';
import { LENS_COLORS } from './scene/heat';
import { FULL, SIMPLE } from './scene/quality';
import { ChangeLog } from './store/changes';
import { FactStore } from './store/facts';
import { FsStore } from './store/fs-store';
import { hotplugs } from './store/hotplug';
import { lensesAt, LensView, MOUNT_LENSES, runningLens } from './store/lens';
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
import { addChoices } from './ui/choices';
import { Clock } from './ui/clock';
import { EntityList, type ListItem } from './ui/entity-list';
import { find } from './ui/find';
import { formatCount, formatPeople, formatSize, formatTime } from './ui/format';
import { inspect, Inspector } from './ui/inspector';
import { Legend } from './ui/lens-panel';
import { MapWindow } from './ui/map-window';
import { showMounts } from './ui/mount-panel';
import { planNetwork, rideFrom, type Network } from './ui/network';
import { NetworkMap, Ride } from './ui/network-map';
import { describePlace, inspectPlace, neighbors, programFile } from './ui/places';
import {
  busiest,
  inspectProcess,
  libraryUsers,
  processName,
  relatives,
  summarize,
} from './ui/process';
import { describeStarts, inspectProgram, startedBy } from './ui/programs';
import { drawMarks, marksOf } from './ui/marks';
import { eyeOf, frameAt, LEAD, SCENES, stateOf } from './ui/film';
import { Player } from './ui/player';
import { showRoads } from './ui/road-legend';
import { StatusLine, Tooltip } from './ui/status';
import { planTour, valueAt } from './ui/tour';
import { TourCard } from './ui/tour-card';
import { Updater } from './updater';

/** The look without a lens. */
const NORMAL = 'Normal';
/** The places of the load and of the disks. */
const LOAD = 'load/';
const STORAGE = 'quarter/Storage';
/** Ends of the address: the city of this system, or a recording. */
const LIVE = '#live';
const REPLAY = '#replay';
/** The film of the recording that belongs to this website. */
const FILM = '#film';

function svg(id: string): Element {
  const found = document.getElementById(id);
  if (found === null) {
    throw new Error(`index.html lacks #${id}`);
  }
  return found;
}

function element<T extends HTMLElement | SVGElement>(id: string, type: new () => T): T {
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
/** So long is a slice of that, per picture. */
const LENS_SLICE_MS = 4;
const MAX_CHANGES = 12;
const MAX_MATCHES = 100;
const MAX_BUSY = 24;
/** As many buildings as the registry has room for. */
const MAX_PROGRAMS = 60;
/** A press that moves further than this is a drag, not a click. */
const CLICK_TOLERANCE_PX = 5;
/** Set once somebody found out how to use the city. */
const KNOWS_KEY = 'procpolis.knows';
/** Whether somebody chose the simpler picture, or the full one. */
const PICTURE_KEY = 'procpolis.picture';
/** From when to when the signs are light, in hours. */
const DAY = { from: 6, to: 20 };

function describeCoverage({ scanning, unwatched }: Coverage): string {
  if (scanning) {
    return 'still reading more';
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

/** The city, or null if the browser can't draw in 3D. */
function openCity(canvas: HTMLCanvasElement): City | null {
  try {
    return new City(canvas, element('labels', HTMLDivElement));
  } catch (error) {
    if (canvas.getContext('webgl2') !== null) {
      throw error; // the reason is another one
    }
    return null;
  }
}

/** Shows the city that `source` sends. `replay` is the same source, if that is a recording. */
function run(
  source: StreamSource,
  status: StatusLine,
  replay: RecordingSource | null,
  isOwn = false,
): void {
  const canvas = element('city', HTMLCanvasElement);
  const city = openCity(canvas);
  if (city === null) {
    status.set(
      'error',
      'This browser can’t draw in 3D. Turn on graphics acceleration in its settings, or open the link in another browser.',
    );
    return;
  }
  const tooltip = new Tooltip(element('tooltip', HTMLDivElement));
  const store = new FsStore();
  /** When it is in the city, as in Date.now(). */
  const date = (): number => replay?.date ?? Date.now();
  const clock = new Clock(
    element('hour', HTMLInputElement),
    element('hour-text', HTMLOutputElement),
    element('hour-now', HTMLInputElement),
    (hour) => {
      city.setHour(hour);
      document.body.classList.toggle('night', hour < DAY.from || hour > DAY.to);
    },
    () => new Date(date()),
  );
  const log = new ChangeLog(MAX_CHANGES);
  const updater = new Updater(store, city);
  updater.isSteady = replay !== null;
  let mounts: readonly Mount[] = [];
  let coverage: Coverage = { scanning: true, unwatched: 0 };
  let inKeyframe = true; // nothing to show before the first one is complete
  let connected = false;
  /** Whether the graphics card has dropped the city, for example because its driver was restarted. */
  let isDropped = false;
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
  const inspector = new Inspector(element('inspector', HTMLElement), {
    title: element('inspector-title', HTMLElement),
    now: element('inspector-now', HTMLElement),
    about: element('inspector-about', HTMLElement),
    few: element('inspector-facts', HTMLElement),
    more: element('inspector-more', HTMLDetailsElement),
    moreTitle: element('inspector-more-title', HTMLElement),
    others: element('inspector-others', HTMLElement),
  });
  /** What happened gets older with the time of the city. That of a recording can stand still. */
  const seconds = (): number => (replay === null ? performance.now() : replay.at) / 1000;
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
  /** The station of what is selected: the landmark it is, or stands in. */
  const stationOfSelected = (): string | null => {
    const spot = whereIs(selected);
    const place = typeof spot === 'string' ? findPlace(spot) : undefined;
    return place === undefined ? null : `quarter/${place.quarter.name}`;
  };
  const showStations = (): void => {
    const at = stationOfSelected();
    networkMap.show(network, at);
    ride.show(network, at);
    // On the card of the landmark itself, say why its station is red.
    const station = at === null || at !== selected ? null : rideFrom(network, at)?.at;
    element('inspector-care', HTMLElement).textContent = station?.needsCare ? station.value : '';
    element('mounts-panel', HTMLDetailsElement).hidden =
      selected !== STORAGE || mounts.length === 0;
  };
  const showSelected = (): void => {
    showStations();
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
  /** The hint goes for good once it isn't needed, and the greeting of the demo with it. */
  const learned = (): void => {
    element('hint', HTMLElement).hidden = true;
    element('welcome', HTMLElement).hidden = true;
    window.localStorage.setItem(KNOWS_KEY, 'yes');
  };
  const select = (id: Spot | null): void => {
    if (id !== null) {
      learned();
      tour.end(); // whoever picks something goes their own way
    }
    selected = id;
    showSelected();
  };
  const goButton = element('inspector-go', HTMLButtonElement);
  for (const move of ['pointerdown', 'wheel'] as const) {
    canvas.addEventListener(
      move,
      () => {
        goButton.hidden = false;
      },
      { passive: true },
    );
  }
  const goTo = (id: Spot): void => {
    const spot = whereIs(id);
    if (spot !== null) {
      if (mapWindow.isOpen) {
        mapWindow.close(); // or it would hide what one wants to see
      }
      select(id);
      city.flyTo(spot);
      goButton.hidden = true; // until somebody looks elsewhere
    }
  };
  let network: Network = { north: [], south: [] };
  let trains = 0;
  const networkMap = new NetworkMap(
    { north: element('north', HTMLElement), south: element('south', HTMLElement) },
    svg('mini-stations'),
    [...document.querySelectorAll('.train')],
    goTo,
  );
  const ride = new Ride(element('ride', HTMLElement), goTo);
  element('load', HTMLButtonElement).addEventListener('click', () => {
    goTo(LOAD);
  });
  const results = new EntityList<Spot>(element('results', HTMLElement), goTo);
  const search = (): readonly ListItem<Spot>[] => find(mapWindow.text, plan, processes, store);
  const mapWindow = new MapWindow(
    {
      map: element('map', HTMLElement),
      opener: element('map-open', HTMLButtonElement),
      closer: element('map-close', HTMLButtonElement),
      search: element('search', HTMLInputElement),
      tabs: [...document.querySelectorAll<HTMLButtonElement>('#views button')],
      viewOf: (view) => element(`view-${view}`, HTMLElement),
    },
    () => {
      learned();
      showMap();
      if (mapWindow.view === 'results') {
        const found = search();
        results.show(found);
        element('no-results', HTMLElement).textContent =
          found.length === 0
            ? `Nothing here has “${displayName(mapWindow.text, 60)}” in its name.`
            : '';
      }
    },
    () => {
      const best = search()[0]?.id ?? null;
      if (best !== null) {
        goTo(best);
      }
    },
  );
  const showTourValue = (): void => {
    if (tour.stop !== null) {
      tour.showValue(valueAt(tour.stop, network, findPlace(LOAD)?.building?.summary ?? null));
    }
  };
  const tour = new TourCard(
    {
      card: element('tour', HTMLElement),
      name: element('tour-name', HTMLElement),
      text: element('tour-text', HTMLElement),
      value: element('tour-value', HTMLElement),
      line: element('tour-line', HTMLElement),
      back: element('tour-back', HTMLButtonElement),
      next: element('tour-next', HTMLButtonElement),
      end: element('tour-end', HTMLButtonElement),
    },
    ({ id }) => {
      showTourValue();
      if (id === null) {
        city.flyHome();
      } else if (id === LOAD) {
        city.flyToRing(); // the load itself stands in the power station
      } else {
        city.flyTo(id, true);
      }
    },
    () => {
      city.rest();
    },
  );
  for (const button of document.querySelectorAll('.tour-start')) {
    button.addEventListener('click', () => {
      learned();
      if (mapWindow.isOpen) {
        mapWindow.close();
      }
      showSettings(false);
      select(null);
      tour.start(planTour((id) => findPlace(id) !== undefined));
    });
  }
  const settings = element('settings', HTMLElement);
  const settingsOpener = element('settings-open', HTMLButtonElement);
  const showSettings = (isOpen: boolean): void => {
    settings.hidden = !isOpen;
    settingsOpener.setAttribute('aria-expanded', String(isOpen));
  };
  const simple = element('simple', HTMLInputElement);
  const showSimple = (isSimple: boolean): void => {
    simple.checked = isSimple;
    city.setQuality(isSimple ? SIMPLE : FULL);
  };
  const chosen = window.localStorage.getItem(PICTURE_KEY);
  showSimple(
    chosen === null ? window.matchMedia('(pointer: coarse)').matches : chosen === 'simple',
  );
  simple.addEventListener('change', () => {
    window.localStorage.setItem(PICTURE_KEY, simple.checked ? 'simple' : 'full');
    showSimple(simple.checked);
  });
  city.onSlow = () => {
    // Whoever chose it themselves keeps it.
    if (!simple.checked && window.localStorage.getItem(PICTURE_KEY) === null) {
      showSimple(true);
      element('simple-why', HTMLElement).textContent =
        'Turned on because this computer drew the city slowly. No shadows, and fewer details.';
    }
  };
  settingsOpener.addEventListener('click', () => {
    showSettings(settings.hidden !== false);
  });
  element('settings-close', HTMLButtonElement).addEventListener('click', () => {
    showSettings(false);
    settingsOpener.focus();
  });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault(); // some browsers empty the search themselves
      if (mapWindow.isOpen) {
        mapWindow.back();
      } else if (!settings.hidden) {
        showSettings(false);
      } else if (tour.stop !== null) {
        tour.end();
      } else {
        select(null);
      }
    } else if (event.key === '/' && !mapWindow.isOpen && connected) {
      event.preventDefault(); // or the slash would be the first thing to search for
      mapWindow.open();
    }
  });
  const nearby = new EntityList<Spot>(element('inspector-places', HTMLElement), goTo);
  const peopleList = new EntityList<string>(element('people', HTMLElement), goTo);
  goButton.addEventListener('click', () => {
    if (selected !== null) {
      goTo(selected);
    }
  });
  element('inspector-close', HTMLButtonElement).addEventListener('click', () => {
    select(null);
  });

  const changeList = new EntityList(element('changes', HTMLElement), goTo);
  const matchList = new EntityList(element('matches', HTMLElement), goTo);
  let lensName = NORMAL;
  const lenses = [runningLens(processes), ...lensesAt(date)];
  /** When time alone may have put files into another category. */
  let lensDue = 0;
  let lens: LensView | null = null;
  /** The files that are being sorted by a lens, and those that changed in the meantime. */
  let sorting: { view: LensView; work: Work<number[]>; late: number[] } | null = null;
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
    const chosen =
      MOUNT_LENSES.find(({ label }) => label === lensName)?.create(store, mounts) ??
      lenses.find(({ label }) => label === lensName);
    if (chosen === undefined) {
      sorting = null;
      showLens(null);
    } else {
      sortFiles(new LensView(chosen, store));
    }
  };
  const showLens = (view: LensView | null): void => {
    lens = view;
    city.setLens(lens);
    legend.open(lens);
    showMatches();
  };
  /** Begins to sort all files by a lens. A slice of that is done with every picture. */
  const sortFiles = (view: LensView): void => {
    sorting = { view, work: view.sort(), late: [] };
  };
  const sortOn = (now: number): void => {
    if (sorting === null) {
      if (lens !== null && now >= lensDue) {
        sortFiles(lens);
      }
      return;
    }
    const { view, work, late } = sorting;
    const sorted = proceed(work, LENS_SLICE_MS);
    if (sorted === null) {
      return;
    }
    sorting = null;
    lensDue = now + LENS_INTERVAL_MS;
    const changed = sorted.value.concat(view.update(late));
    if (view === lens) {
      city.recolor(changed);
    } else {
      showLens(view);
    }
  };
  /** Follows files that changed. */
  const sortAgain = (rows: readonly number[]): void => {
    if (lens !== null) {
      city.recolor(lens.update(rows));
    }
    if (sorting !== null) {
      sorting = { ...sorting, late: sorting.late.concat(rows) };
    }
  };
  const lensNames = [NORMAL, ...[...lenses, ...MOUNT_LENSES].map(({ label }) => label)];
  addChoices(element('lens', HTMLElement), lensNames, (name) => {
    lensName = name;
    // Whoever closes the card should still know why the city is so colorful.
    settingsOpener.textContent = name === NORMAL ? 'Light and color' : `Color: ${name}`;
    openLens();
  });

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

  /** Whether the first look at the city is over, or on its way. */
  let isOpened = false;
  const hasFilm = replay !== null && isOwn;
  /** The folders at the end of a recording. */
  const lastFolders = new Set<number>();
  const film = element('film', HTMLElement);
  /** When the film began, while it runs, and which scene is shown. */
  let filmFrom: number | null = null;
  let filmScene = -1;
  const startFilm = (): void => {
    filmFrom = performance.now();
    filmScene = -1;
    select(null); // its marker would be in the picture
    film.hidden = false;
    film.dataset.start = String(filmFrom);
    document.body.classList.add('film');
  };
  const endFilm = (): void => {
    if (filmFrom === null || replay === null) {
      return;
    }
    filmFrom = null;
    film.hidden = true;
    delete film.dataset.state;
    document.body.classList.remove('film');
    clock.show();
    city.flyHome();
    replay.speed = 1;
    replay.play();
  };
  element('film-end', HTMLButtonElement).addEventListener('click', endFilm);
  window.addEventListener('keydown', ({ key }) => {
    if (key === 'Escape') {
      element('welcome', HTMLElement).hidden = true;
      endFilm();
    }
  });
  const filmButton = element('film-start', HTMLButtonElement);
  filmButton.hidden = !hasFilm;
  filmButton.addEventListener('click', startFilm);
  // Behind the demo is no live city to go back to.
  element('player-leave', HTMLAnchorElement).hidden = hasFilm;
  const welcome = element('welcome', HTMLElement);
  element('welcome-film', HTMLButtonElement).addEventListener('click', () => {
    welcome.hidden = true;
    startFilm();
  });
  element('welcome-close', HTMLButtonElement).addEventListener('click', () => {
    welcome.hidden = true;
  });
  // For tools/demo/film.mjs, which takes the film picture by picture.
  film.dataset.lead = String(LEAD);
  film.dataset.lengths = JSON.stringify(SCENES.map(({ seconds }) => seconds));

  /** The largest folder with this name. */
  const folderOf = (name: string): number | null => {
    let best: number | null = null;
    for (let row = 1; row < store.rowCount; row++) {
      if (store.names[row] === name && store.kinds[row] === EntityKind.Dir) {
        const { entries } = updater.layout;
        best = best === null || (entries[row] ?? 0) > (entries[best] ?? 0) ? row : best;
      }
    }
    return best;
  };
  /** Where the folders of the film are at the end of the recording, when all their files are there. */
  const filmFolders = new Map<string, readonly [number, number, number]>();
  const findFilmFolders = (): void => {
    for (const { at } of SCENES.map(({ view }) => view[0])) {
      const row = at.startsWith('folder/') ? folderOf(at.slice(7)) : null;
      const middle = row === null ? null : city.middleOf(row);
      if (middle !== null) {
        filmFolders.set(at, middle);
      }
    }
  };
  const middleOf = (at: string): readonly [number, number, number] =>
    filmFolders.get(at) ??
    city.middleOf(plan.places.find(({ id }) => id.startsWith(at))?.id ?? at) ?? [0, 0, 0];
  let filmTarget: readonly [number, number, number] = [0, 0, 0];

  const showFilm = (now: number): void => {
    if (filmFrom === null || replay === null) {
      return;
    }
    const frame = frameAt((now - filmFrom) / 1000);
    const scene = SCENES[frame?.scene ?? -1];
    if (frame === null || scene === undefined) {
      endFilm();
      return;
    }
    const { view, hour } = stateOf(scene, frame.share);
    if (frame.scene !== filmScene) {
      filmScene = frame.scene;
      const [from, to] = scene.time;
      replay.speed = (to - from) / scene.seconds;
      replay.seek(from * 1000);
      replay.play();
      element('film-text', HTMLElement).textContent = scene.text;
      film.dataset.names = String(scene.hasNames === true);
    }
    if (frame.isCovered) {
      // What belongs to the new time may only get its place now.
      filmTarget = middleOf(view.at);
    }
    film.dataset.state = frame.isCovered ? 'covered' : 'shown';
    const { eye, target } = eyeOf(view, filmTarget);
    city.lookFrom(new Vector3(...eye), new Vector3(...target));
    city.setHour(hour);
    element('film-dark', HTMLElement).style.opacity = String(frame.dark);
    const text = element('film-text', HTMLElement);
    text.style.opacity = String(scene.text === '' ? 0 : frame.words);
    element('film-title', HTMLElement).style.opacity = String(frame.title);
  };

  /** Since the last look at the city, the recording went to another time. */
  let hasJumped = false;
  const updateCity = (now: number): void => {
    const news = updater.step(now, hasJumped);
    if (news === null) {
      return;
    }
    const { rows, isFirst } = news;
    if (!isOpened) {
      isOpened = true;
      if (replay !== null) {
        for (const [id, row] of store.entities()) {
          if (store.kinds[row] === EntityKind.Dir) {
            lastFolders.add(id);
          }
        }
        findFilmFolders();
        // The city has room for all that comes. Now back to the start, before anybody sees it.
        replay.play();
        sortAgain(updater.step(now, true)?.rows ?? []);
      }
      if (window.location.hash === FILM && hasFilm) {
        startFilm();
      } else {
        city.open();
        welcome.hidden = !hasFilm;
      }
    }
    if (updater.layout.terrain !== terrain) {
      // A new city has other places for the landmarks.
      terrain = updater.layout.terrain;
      placesChanged = true;
      placesDue = 0;
    }
    if (isFirst && lensName !== NORMAL) {
      openLens(); // every row is new
    } else {
      sortAgain(rows);
    }
    if (!isFirst && !coverage.scanning && !hasJumped) {
      // Directories change with everything inside them; lighting them up would say nothing.
      const files = rows.filter((row) => store.kinds[row] === EntityKind.File);
      city.highlight(files, 'changed');
    }
    hasJumped = false;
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
    sortAgain(processes.takeTouchedPrograms().flatMap((id) => rowOf(id) ?? []));
    const { terrain: land } = updater.layout;
    network = planNetwork(plan, (x) => land.riverAt(x));
    trains = trainsFor(findPlace(LOAD)?.building?.pace ?? 0, trains);
    networkMap.showTrains(trains);
    const end = performance.now();
    placesDue = end + (end - start) / UPDATE_SHARE;
  };

  /** Fills the open view of the map. Nobody sees the others. */
  const showMap = (): void => {
    if (!mapWindow.isOpen) {
      return;
    }
    const [busy] = busiest(processes.byId.keys(), processes, 1);
    element('busiest-program', HTMLElement).textContent = busy?.name ?? 'None running';
    const latest = log.recent[0]?.path;
    element('latest-change', HTMLElement).textContent =
      latest === undefined
        ? 'None yet'
        : displayName(latest.slice(latest.lastIndexOf('/') + 1), 60);
    element('coverage', HTMLElement).textContent =
      `${formatCount(store.size)} files and folders, ${formatPeople(processes.byId.size)}, ${replay === null ? describeCoverage(coverage) : 'recorded'}`;
    const load = findPlace(LOAD)?.building;
    element('load', HTMLButtonElement).hidden = !load;
    element('load-text', HTMLElement).textContent =
      `Load ${load?.summary ?? ''}, ${trains === 1 ? '1 train' : `${String(trains)} trains`}`;
    if (mapWindow.view === 'programs') {
      element('starts', HTMLParagraphElement).textContent = describeStarts(
        programs,
        facts.number('lives', '', 'watched'),
      );
      if (!peopleList.busy) {
        showInhabitants();
      }
    }
    if (mapWindow.view === 'changes' && !changeList.busy) {
      changeList.show(
        log.recent.map(({ id, kind, path, at }) => ({
          id: kind === 'deleted' ? null : id,
          name: `${kind}: ${displayName(path.slice(path.lastIndexOf('/') + 1), 60)}`,
          detail: `${formatTime(at).slice(-8)}  ${displayName(path, 200)}`,
        })),
      );
    }
  };

  const updatePanels = (): void => {
    if (!isDropped) {
      status.set(coverage.scanning ? 'info' : 'ok', `${formatCount(store.size)} files so far…`);
    }
    const ui = element('ui', HTMLElement);
    if (ui.hidden) {
      ui.hidden = false;
      element('hint', HTMLElement).hidden = window.localStorage.getItem(KNOWS_KEY) !== null;
    }
    showSelected();
    showTourValue();
    showMap();
    if (lens !== null && !settings.hidden && !matchList.busy) {
      showMatches();
    }
  };

  city.start((now) => {
    if (inKeyframe) {
      return;
    }
    updateCity(now);
    showFilm(now);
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
    sortOn(now);
    if (connected && now >= panelsDue) {
      updatePanels();
      if (filmFrom === null) {
        clock.refresh();
      }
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

  canvas.addEventListener('webglcontextlost', () => {
    isDropped = true;
    status.set('error', 'The graphics card stopped drawing the city. Waiting for it…');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    window.location.reload(); // everything on the card is gone, so start over
  });

  let greeted = false;
  let keyframeStarted = false;
  /** In a recording, on the way to another time. */
  let isJumping = false;
  let dropped = 0;

  const handle = (message: ServerMessage): void => {
    switch (message.kind) {
      case 'hello':
        // An older recording has another schema, which only ever grows. Its version was checked before.
        if (
          replay === null &&
          (message.protocolVersion !== PROTOCOL_VERSION || message.schemaHash !== SCHEMA_HASH)
        ) {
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
          if (isJumping) {
            store.beginJump(); // who is there in both times stays where it is
          } else {
            store.clear();
            updater.reset();
          }
          facts.clear();
          hotplugShown = null;
          processes.clear();
          sockets.clear();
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
          log.apply(store, message.fsCreates, message.fsDeletes, date());
        }
        if (message.coverage !== null) {
          if (coverage.scanning && !message.coverage.scanning && !isJumping) {
            updater.tidy(); // while files kept coming, each went where there was room
          }
          coverage = message.coverage;
        }
        if (message.mounts !== null) {
          const moved = !samePlaces(mounts, message.mounts);
          mounts = message.mounts;
          showMounts(element('mounts-title', HTMLElement), element('mounts', HTMLElement), mounts);
          if (moved && !inKeyframe && MOUNT_LENSES.some((l) => l.label === lensName)) {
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
      // Another connection starts from scratch: with a greeting and a complete keyframe.
      greeted = false;
      keyframeStarted = false;
      status.set('info', replay === null ? 'Connected. Authenticating…' : 'Reading the recording…');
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
    onJump: () => {
      keyframeStarted = false;
      isJumping = true;
      log.clear();
      programs.clear();
      signals.clear();
      accesses.clear();
      denials.clear();
      begun.clear();
      failed.clear();
      written.clear();
    },
    onArrival: () => {
      isJumping = false;
      hasJumped = true;
      // Their ground stays empty until they come. Without it, their surroundings would have to make room again.
      store.endJump(lastFolders);
    },
    onClose: (reason, isFinal) => {
      connected = false;
      status.set('error', isFinal ? reason : `${reason} Trying again…`);
    },
  });
}

/**
 * Asks for a recording, and plays it. `token` is that of the live city, if there is one to go back to, and `hasOwn` says
 * whether this website has a recording of its own.
 */
function askForRecording(token: string | null, status: StatusLine, hasOwn: boolean): void {
  const card = element('open', HTMLElement);
  const input = element('open-file', HTMLInputElement);
  const problem = element('open-problem', HTMLElement);
  const live = element('open-live', HTMLElement);
  if (token === null && !hasOwn) {
    live.textContent =
      'To see your own system instead, open the link that procpolis-server printed.';
  } else {
    const link = document.createElement('a');
    link.href = LIVE;
    link.className = 'link';
    link.textContent = hasOwn ? 'Back to the demo' : 'Back to the live city';
    live.replaceChildren(link);
  }
  const open = async (file: File): Promise<void> => {
    problem.textContent = '';
    const recording = await readRecording(file)
      .then(openRecording)
      .catch(() => 'This file can’t be read. It is damaged, or larger than 1 GiB.');
    if (typeof recording === 'string') {
      problem.textContent = recording;
    } else if (!card.hidden) {
      card.hidden = true;
      play(recording, status);
    }
  };
  input.addEventListener('change', () => {
    const [file] = input.files ?? [];
    if (file !== undefined) {
      void open(file);
    }
  });
  window.addEventListener('dragover', (event) => {
    event.preventDefault(); // or the browser shows the file instead of the page
    card.classList.add('over');
  });
  window.addEventListener('dragleave', () => {
    card.classList.remove('over');
  });
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    card.classList.remove('over');
    const file = event.dataTransfer?.files[0];
    if (file !== undefined) {
      void open(file);
    }
  });
  card.hidden = false;
}

function play(recording: Recording, status: StatusLine, isOwn = false): void {
  const source = new RecordingSource(recording);
  new Player(
    source,
    element('player-toggle', HTMLButtonElement),
    element('player-at', HTMLInputElement),
    element('player-time', HTMLOutputElement),
    element('player-speed', HTMLSelectElement),
  );
  drawMarks(element('player-marks', SVGSVGElement), marksOf(recording.parts));
  element('player', HTMLElement).hidden = false;
  run(source, status, source, isOwn);
}

/** The recording that belongs to this website, if it was built with one (VITE_RECORDING). */
async function playOwn(url: string, status: StatusLine): Promise<void> {
  status.set('info', 'Loading the city…');
  const recording = await fetch(url)
    .then((response) => (response.ok ? response.blob() : Promise.reject(new Error('missing'))))
    .then((file) => readRecording(file))
    .then(openRecording)
    .catch(() => 'The recording of this website can’t be loaded.');
  if (typeof recording === 'string') {
    status.set('error', recording);
  } else {
    play(recording, status, true);
  }
}

// Whoever pastes a new link into this tab changes only the fragment, and for that no browser loads the page again.
window.addEventListener('hashchange', () => {
  if (window.location.hash.startsWith('#t=') || [LIVE, REPLAY].includes(window.location.hash)) {
    window.location.reload();
  }
});

const status = new StatusLine(element('status', HTMLDivElement));
const token = takeToken(window.location, window.history, window.sessionStorage);
const own: unknown = import.meta.env.VITE_RECORDING;
const hasOwn = typeof own === 'string' && own !== '';
if (window.location.hash !== REPLAY && hasOwn) {
  void playOwn(own, status);
} else if (token === null || window.location.hash === REPLAY) {
  askForRecording(token, status, hasOwn);
} else {
  run(new WebSocketSource(webSocketUrl(window.location), token), status, null);
}
