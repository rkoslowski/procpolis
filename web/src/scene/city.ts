import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';

import { Building } from '../layout/buildings';
import { BANK, CENTER } from '../layout/center';
import { isGround, type CivicPlan } from '../layout/civic-layout';
import { boxOf, pickRow, type CityLayout } from '../layout/districts';
import { FLOOR } from '../layout/plots';
import { borderOf } from '../layout/ground';
import type { Road } from '../layout/roads';
import { Terrain } from '../layout/terrain';
import type { Box, Rect } from '../layout/treemap';
import { finish, Pace, proceed, type Work } from '../layout/work';
import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { displayName } from '../sanitize/name';
import type { FsStore } from '../store/fs-store';
import { NONE, type LensView } from '../store/lens';
import { Boxes } from './boxes';
import { CALL_SECONDS, Launches } from './calls';
import { Daylight } from './daylight';
import { Fence } from './fence';
import { Glows, type Glow, type Light } from './glows';
import { Ground } from './ground';
import { LENS_COLORS } from './heat';
import {
  boxMaterial,
  FAR_WALLS,
  LIT_LEVEL,
  LIT_LEVELS,
  litShare,
  PAINTED,
  WARMTH,
  WARMTHS,
} from './kit/material';
import { Labels, type Nameable } from './labels';
import { Lamps } from './lamps';
import { Landmarks } from './landmarks';
import { Parks } from './parks';
import { Ring } from './ring';
import { Ringbahn } from './ringbahn';
import { FULL, Pictures, ratioFor, type Quality } from './quality';
import { isSamePlace, RISE_SECONDS, riseTo, setRiseTime, type Rise } from './rise';
import { River } from './river';
import { Roads } from './roads';
import { Shine } from './shine';
import { Surroundings } from './surroundings';
import { Models } from './models';

/** Choosing labels looks at many directories; moving the chosen ones is cheap. */
const LABEL_INTERVAL_MS = 200;
/** Parks and streets are written all at once, so not more often than this. */
const GROUND_INTERVAL_MS = 250;
/** So long is a slice of the work on colors and trees, per picture. */
const SLICE_MS = 4;
/** So long after the last movement, only about 30 pictures per second are drawn. */
const QUIET_AFTER_MS = 1000;
/** A little less than two pictures at 60 per second, because they never come exactly in time. */
const QUIET_INTERVAL_MS = 30;
/** How often the models near the camera are chosen again while it moves. */
const MODEL_INTERVAL_MS = 120;
/** Drawing all shadows again takes long, so it is done less often than once per picture. */
const SHADOW_INTERVAL_MS = 120;
const WALLS = FAR_WALLS.map((color) => new THREE.Color(color));
/** Buildings a lens has nothing to say about. */
const LENS_OTHER = new THREE.Color(0x8d8f94);
const LENS_PAINTS = LENS_COLORS.map((color) => new THREE.Color(color));
const MARKER = 0xffffff;
const FLIGHT_MS = 700;
/** On the tour there is time to see where one flies. */
const TOUR_FLIGHT_MS = 2600;
/** How much higher the middle of such a flight is, compared with its length. */
const TOUR_ARC = 0.12;
/** After it, the camera goes slowly around what it shows, for a while: a whole turn would take four minutes. */
const TOUR_TURN = { speed: 0.25, ms: 20_000 } as const;
/** The first look at the city comes down from high above, that many times further away than it ends. */
const OPENING = { ms: 3500, from: 2.6 } as const;
/** Where the camera looks at first, and from where: low over the files in front, with the inner city in view. */
const HOME = { target: [0, 0, -20], position: [0, 210, 430] } as const;
/** The place that the Ringbahn stands for: the load of the system. */
const LOAD = 'load/';
/** The landmark of the kernel. */
const KERNEL = 'quarter/Reichstag';
/** Lower than this, the camera can stand next to the tallest tower. Above, nothing is close to it. */
const SKYLINE = 200;
/** How far the river reaches, compared with the city: it ends in the haze. */
const RIVER_REACHES = 3;
/** The same for the land around it. */
const LAND_REACHES = 12;
/** From this far away, the center has one name instead of one for each landmark. */
const ONE_NAME_FROM = 1500;

/** With more changes at once, nobody could follow them anyway. */
const MOST_RISING = 2000;

/** Something to point at: a store row (a file or directory), or the id of a place in a quarter. */
export type Spot = number | string;

/** Whether somebody asked their system for less motion. */
const isStill = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function withoutBottom(box: THREE.BufferGeometry): THREE.BufferGeometry {
  const open = box.clone();
  // The sides are in the order +x, -x, +y, -y, +z, -z, with six indices each.
  const all = Array.from(box.index?.array ?? []);
  open.setIndex(all.filter((_, i) => Math.floor(i / 6) !== 3));
  open.clearGroups();
  return open;
}

/** A camera movement in progress. */
interface Flight {
  readonly start: number;
  readonly duration: number;
  /** How much higher than a straight line its middle is. */
  readonly arc: number;
  /** For how long the camera goes around what it shows, once it is there. */
  readonly turnFor: number;
  readonly fromTarget: THREE.Vector3;
  readonly toTarget: THREE.Vector3;
  readonly fromPosition: THREE.Vector3;
  readonly toPosition: THREE.Vector3;
}

/** What is drawn for one plan of the city. A new plan gets a new one. */
export interface Drawn {
  readonly layout: CityLayout;
  readonly boxes: Boxes;
  /** Paving, lawns and streets of the files. */
  readonly sheets: Ground;
}

/**
 * The Three.js scene. Ground paints the folders, and Boxes draws a box with painted windows for each file, a few
 * thousand per draw call. The alternative, one Mesh per building, costs a draw call each and stops scaling at a few
 * thousand buildings. Near the camera, Models draws real buildings in place of the boxes (ADR 0033).
 */
export class City {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.5, 5000);
  private readonly controls: MapControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  /** A unit cube with its corner at the origin, like the boxes in CityLayout. */
  private readonly unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5);
  /** The same without its bottom, which nobody ever sees: a sixth less to draw. */
  private readonly openBox = withoutBottom(this.unitBox);
  private readonly material = boxMaterial();
  private readonly models = new Models();
  private readonly shine = new Shine();
  private readonly glows = new Glows(this.openBox);
  private readonly ring = new Ring();
  private readonly roads = new Roads();
  private readonly launches = new Launches();
  private readonly roadStart = new THREE.Vector3();
  private readonly parks = new Parks();
  private readonly lamps = new Lamps();
  /** Around the ground of a selected folder. */
  private readonly fence = new Fence();
  private readonly surroundings = new Surroundings();
  private readonly daylight: Daylight;
  private drawn: Drawn | null = null;
  /** The rows that got another color while a new city is prepared. */
  private late: Set<number> | null = null;
  private modelsDue = 0;
  private groundDue = 0;
  /** Whether folders have other colors than those that are drawn. */
  private isPaintStale = false;
  /** The state of the ground that is drawn. */
  private groundDrawn: { readonly layout: CityLayout; readonly changes: number } | null = null;
  /** Where the camera was when the models were chosen, and whether anything else changed since. */
  private readonly chosenFrom = new THREE.Matrix4();
  /** Where the houses were that are about to change. */
  private readonly before = new Map<number, Box>();
  /** Houses that come out of the ground, and those that are gone since the models were chosen. */
  private readonly rising = new Map<number, Rise>();
  private readonly gone = new Set<number>();
  /** When the last one of them is done. */
  private risingUntil = 0;
  private shadowsStale = true;
  private shadowsDue = 0;
  private modelsStale = true;
  private readonly labels: Labels;
  private readonly landmarks = new Landmarks(this.unitBox);
  private readonly river = new River();
  private readonly ringbahn = new Ringbahn();
  /** The land on which the city stands that is shown. */
  private terrain: Terrain | null = null;
  private isBuilt: CityLayout['isBuilt'] = () => false;
  private labelsDue = 0;
  private store: FsStore | null = null;
  private readonly color = new THREE.Color();
  /** The light in the windows of the buildings whose program is running. */
  private lights: ReadonlyMap<number, Light> = new Map();
  private side = 0;
  private cameraMoved = false;
  private flight: Flight | null = null;
  /** When the first look at the city began, while it lasts. */
  private opening: number | null = null;
  /** Until when the camera goes around what it shows. */
  private turnUntil = 0;
  private lens: LensView | null = null;
  /** The lens for which the next city is being made. */
  private preparedFor: LensView | null = null;
  /** Up to this row, the boxes have the colors of the lens. */
  private painted = Infinity;
  /** The work on trees and ponds, and whether the ground has changed since it began. */
  private parksWork: Work<void> | null = null;
  private areParksLate = false;
  /** When the camera moved for the last time, and when the last picture was drawn. */
  private movedAt = 0;
  private drawnAt = 0;
  private selected: Spot | null = null;
  private isHome = false;
  private quality = FULL;
  private readonly pictures = new Pictures();
  /** Called when this computer turns out to be too slow for the quality that is set. */
  onSlow: (() => void) | null = null;
  /** The edges of the selected box, and a beam above it that can be seen from far away. */
  private readonly outline = new THREE.LineSegments(
    new THREE.EdgesGeometry(this.unitBox),
    new THREE.LineBasicMaterial({ color: MARKER }),
  );
  private readonly beam = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
    new THREE.MeshBasicMaterial({ color: MARKER, transparent: true, opacity: 0.7 }),
  );

  constructor(
    private readonly canvas: HTMLCanvasElement,
    labelContainer: HTMLElement,
  ) {
    this.labels = new Labels(labelContainer);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });

    this.daylight = new Daylight(this.renderer, this.scene);

    this.controls = new MapControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.autoRotateSpeed = TOUR_TURN.speed;
    this.controls.zoomToCursor = true;
    this.controls.maxPolarAngle = Math.PI * 0.47;

    this.controls.addEventListener('start', () => {
      this.cameraMoved = true;
      this.flight = null;
      this.turnUntil = 0;
    });
    // Also comes between two pictures, when a wheel turns.
    this.controls.addEventListener('change', () => {
      this.movedAt = performance.now();
    });
    this.outline.visible = false;
    this.beam.visible = false;
    this.scene.add(this.outline, this.beam, this.landmarks.group);
    this.scene.add(
      this.models.group,
      this.parks.group,
      this.lamps.mesh,
      this.fence.mesh,
      this.surroundings.group,
      this.river.group,
      this.ringbahn.group,
      this.shine.group,
      this.glows.group,
      this.ring.mesh,
      this.roads.group,
      this.launches.group,
    );
    this.fitCamera(); // facts can arrive before the first file

    window.addEventListener('resize', () => {
      this.resize();
    });
    this.resize();
  }

  /** Makes everything for a new plan, next to the city that is shown until moveIn(). The plan must not change. */
  *prepare(layout: CityLayout, store: FsStore): Work<Drawn> {
    this.late = new Set();
    this.preparedFor = this.lens;
    this.store ??= store;
    const { rowCount } = store;
    const drawn: Drawn = {
      layout,
      boxes: new Boxes(this.openBox, this.material),
      sheets: new Ground(),
    };
    yield* drawn.boxes.arrange(layout, rowCount);
    const pace = new Pace();
    for (let row = 0; row < rowCount; row++) {
      if (pace.isDue()) yield;
      this.writeBox(row, drawn);
      this.writeColor(row, drawn);
    }
    yield;
    drawn.boxes.flush();
    yield;
    yield* drawn.sheets.draw(layout, this.paintOf);
    return drawn;
  }

  /** Shows a city that is ready, instead of the one before. */
  moveIn(drawn: Drawn, store: FsStore): void {
    const { layout } = drawn;
    if (this.drawn !== null) {
      const { boxes, sheets } = this.drawn;
      this.scene.remove(boxes.group, sheets.group);
      boxes.dispose();
      sheets.dispose();
    }
    this.drawn = drawn;
    this.store = store;
    this.scene.add(drawn.boxes.group, drawn.sheets.group);
    this.glows.clear();
    this.launches.clear();
    this.rising.clear();
    this.gone.clear();
    for (const row of this.models.rows) {
      this.writeBox(row, drawn);
    }
    this.parksWork = null;
    finish(this.parks.draw(layout));
    this.groundDrawn = { layout, changes: layout.groundChanges };
    const late = this.late ?? [];
    this.late = null;
    // If the lens is another one since the colors were written, all of them have to be written again.
    this.painted = this.lens === this.preparedFor ? Infinity : 0;
    this.recolor([...late]);
    this.fit(layout);
    this.shine.show(layout, this.lights);
    this.placeMarker();
    this.modelsDue = 0;
    this.labelsDue = 0;
  }

  /** Comes before the plan changes: remembers where these rows are, so that they can move. */
  remember(rows: readonly number[]): void {
    this.before.clear();
    if (this.drawn !== null && rows.length <= MOST_RISING && !isStill()) {
      for (const row of rows) {
        this.before.set(row, boxOf(this.drawn.layout, row));
      }
    }
  }

  /** Lets new houses rise and old ones sink. */
  private raise({ layout, boxes }: Drawn): void {
    const now = performance.now() / 1000;
    for (const [row, [when]] of this.rising) {
      if (now - when > RISE_SECONDS) {
        this.rising.delete(row);
      }
    }
    for (const [row, before] of this.before) {
      const after = boxOf(layout, row);
      if (!isSamePlace(before, after)) {
        this.gone.add(row);
      }
      const rise = layout.buildings[row] === Building.Folder ? null : riseTo(before, after, now);
      if (rise !== null) {
        this.rising.set(row, rise);
        boxes.setRise(row, rise);
      }
    }
    if (this.before.size > 0) {
      // A little longer, so that the last shadow is that of the finished house.
      this.risingUntil = (now + RISE_SECONDS) * 1000 + 2 * SHADOW_INTERVAL_MS;
    }
    this.before.clear();
  }

  /**
   * Shows what is different in the city since the last time. `changed` are the rows with other boxes, `touched` those
   * with any change.
   */
  update(store: FsStore, changed: readonly number[], touched: readonly number[]): void {
    const { drawn } = this;
    if (drawn === null) {
      return;
    }
    if (changed.length > 0) {
      this.shine.show(drawn.layout, this.lights);
    }
    this.fit(drawn.layout);
    for (const row of changed) {
      this.writeBox(row, drawn);
    }
    this.raise(drawn);
    this.recolor(touched);
    this.recolor(changed);
    this.placeMarker();
  }

  /** Adapts the camera and the land to how large the city is. */
  private fit(layout: CityLayout): void {
    this.modelsStale = true;
    if (layout.terrain !== this.terrain) {
      this.terrain = layout.terrain;
      this.isBuilt = layout.isBuilt;
      this.side = layout.side;
      this.fitCamera();
    }
  }

  /** Colors the city by a lens, or by file size if it is null. The houses far away follow within a moment. */
  setLens(lens: LensView | null): void {
    this.lens = lens;
    this.isPaintStale = true;
    this.groundDue = 0;
    this.models.repaint(this.paintOf, this.litOf);
    this.painted = 0;
  }

  /** Goes on with the colors of all boxes, after another lens was chosen. */
  private paintOn(): void {
    const { drawn, store } = this;
    // The ground comes first, with a picture of its own.
    if (drawn === null || store === null || this.isPaintStale) {
      return;
    }
    const end = performance.now() + SLICE_MS;
    while (this.painted < store.rowCount && performance.now() < end) {
      const next = Math.min(store.rowCount, this.painted + 1024);
      for (let row = this.painted; row < next; row++) {
        this.writeColor(row, drawn);
      }
      this.painted = next;
    }
  }

  /** Gives rows their color again after something other than their box changed. */
  recolor(rows: readonly number[]): void {
    const { drawn, late } = this;
    if (late !== null) {
      rows.forEach((row) => late.add(row));
    }
    if (drawn === null) {
      return;
    }
    for (const row of rows) {
      this.writeColor(row, drawn); // those without a box yet get their color with it
    }
    if (rows.some((row) => this.models.has(row))) {
      this.models.repaint(this.paintOf, this.litOf);
    }
    // Without a lens, folders have no color of their own.
    this.isPaintStale ||=
      this.lens !== null && rows.some((row) => drawn.layout.buildings[row] === Building.Folder);
  }

  /** Lights windows where somebody is: how many processes run the program of a row, and how many processors they use. */
  showPeople(people: ReadonlyMap<number, { readonly count: number; readonly load: number }>): void {
    const before = this.lights;
    this.lights = new Map(
      [...people].map(([row, { count, load }]) => [
        row,
        {
          // One more window for twice as many. All are lit from 64 on.
          level: Math.min(LIT_LEVELS - 1, 1 + Math.round(Math.log2(Math.max(1, count)))),
          // The warmest from one busy processor on; below a fiftieth of one, nobody works.
          warmth: Math.round(
            THREE.MathUtils.clamp(WARMTHS - 1 + 1.5 * Math.log10(load + 1e-9), 0, WARMTHS - 1),
          ),
        },
      ]),
    );
    const rows = new Set([...before.keys(), ...this.lights.keys()]);
    const changed = [...rows].filter((row) => {
      const [a, b] = [before.get(row), this.lights.get(row)];
      return a?.level !== b?.level || a?.warmth !== b?.warmth;
    });
    this.recolor(changed);
    if (changed.length > 0 && this.drawn !== null) {
      this.shine.show(this.drawn.layout, this.lights);
    }
  }

  /** Shows the roads from what is selected. */
  showRoads(roads: readonly Road[]): void {
    const from = this.selected === null ? null : this.boxOf(this.selected);
    this.roads.show(roads, from, (to) => this.boxOf(to));
  }

  /** Where the roads begin: on the roof. */
  private startOfRoads(): THREE.Vector3 | null {
    const box = this.selected === null ? null : this.boxOf(this.selected);
    return (
      box && this.roadStart.set(box.x + box.width / 2, box.base + box.height, box.z + box.depth / 2)
    );
  }

  /** Changes the time of day, from 0 to 24. */
  setHour(hour: number): void {
    this.daylight.setHour(hour);
  }

  /** Shows the quarters next to the files. */
  showPlaces(plan: CivicPlan, plots: Readonly<Record<string, Rect>>): void {
    this.landmarks.show(plan, plots);
    this.ringbahn.run(this.landmarks.find(LOAD)?.building?.pace ?? 0);
    this.placeMarker();
  }

  /** Lights up a building of the quarters to which something just happened. */
  highlightPlace(id: string, glow: Glow): void {
    const box = this.boxOf(id);
    if (box !== null) {
      this.glows.light(id, box, glow);
    }
  }

  /** Marks something, or nothing. With a ring if it is the home of a process that is selected. */
  select(spot: Spot | null, isHome = false): void {
    this.selected = spot;
    this.isHome = isHome;
    this.placeMarker();
  }

  /** The box of something, or null if it isn't in the city. */
  private boxOf(spot: Spot): Box | null {
    if (typeof spot === 'string') {
      const place = this.landmarks.find(spot);
      return place?.box ?? null;
    }
    const box = this.drawn === null ? null : boxOf(this.drawn.layout, spot);
    return box === null || box.width === 0 ? null : box;
  }

  /** How far away the camera has to be for a good view of something. */
  private viewDistance(spot: Spot, { width, depth, height }: Box): number {
    const size = Math.max(width, depth);
    const place = typeof spot === 'string' ? this.landmarks.find(spot) : undefined;
    const isFlat =
      typeof spot === 'string'
        ? place !== undefined && (isGround(place) || place.isDetail === true)
        : this.store?.kinds[spot] === EntityKind.Dir;
    if (isFlat) {
      return size * 1.5; // fills the view
    }
    // A building is shown with its neighborhood. Those in the quarters are taller than wide.
    return typeof spot === 'string' ? size * 5 + height * 2.5 : size * 15 + height * 2;
  }

  /** The first look at the city: comes down to where the camera begins, unless somebody moves it. */
  open(): void {
    if (!this.cameraMoved && !isStill()) {
      this.opening = performance.now();
    }
  }

  /** Ends the slow turn around what the camera shows. */
  rest(): void {
    this.turnUntil = 0;
  }

  /** Back to where the camera was at first. */
  flyHome(): void {
    const { target, position } = this.home();
    this.flyFrom(target, position, true);
  }

  /** Shows the whole Ringbahn, from high enough to see its trains on both sides. */
  flyToRing(): void {
    const box = new THREE.Box3();
    for (const { x, z } of this.terrain?.ring ?? []) {
      box.expandByPoint(new THREE.Vector3(x, 0, z));
    }
    if (box.isEmpty()) {
      this.flyHome();
      return;
    }
    const target = box.getCenter(new THREE.Vector3());
    const { x: width, z: depth } = box.getSize(new THREE.Vector3());
    // In a narrow window its width is what has to fit.
    const distance = Math.max(depth, width / Math.min(this.camera.aspect, 1.9)) * 1.25;
    this.flyFrom(
      target,
      new THREE.Vector3(0, 0.75, 0.66).multiplyScalar(distance).add(target),
      true,
    );
  }

  private home(): { readonly target: THREE.Vector3; readonly position: THREE.Vector3 } {
    return {
      target: new THREE.Vector3(...HOME.target),
      position: new THREE.Vector3(...HOME.position).multiplyScalar(1 + 0.8 * this.spread),
    };
  }

  /** Moves the camera to something. It keeps its direction of view. On a tour it takes its time. */
  flyTo(spot: Spot, isTour = false): void {
    const box = this.boxOf(spot);
    if (box === null) {
      return;
    }
    // A quarter with a landmark has to fit up to the top of its tallest tower.
    const place = typeof spot === 'string' ? this.landmarks.find(spot) : undefined;
    // A detail stands nowhere, so its landmark is what to look at.
    const skyline =
      place === undefined
        ? 0
        : this.landmarks.skyline(
            place.isDetail === true ? `quarter/${place.quarter.name}` : place.id,
          );
    const distance =
      skyline > 0
        ? Math.hypot(box.width, box.depth, skyline) /
          2 /
          Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2))
        : this.viewDistance(spot, box);
    const toTarget = new THREE.Vector3(
      box.x + box.width / 2,
      // The towers in the quarters are so tall that their middle is what to look at.
      skyline > 0 ? skyline / 2 : box.base + (typeof spot === 'string' ? box.height / 2 : 0),
      box.z + box.depth / 2,
    );
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    this.flyFrom(toTarget, toTarget.clone().addScaledVector(direction, distance), isTour);
  }

  private flyFrom(toTarget: THREE.Vector3, toPosition: THREE.Vector3, isTour: boolean): void {
    this.cameraMoved = true;
    this.turnUntil = 0;
    const still = isStill();
    const duration = isTour ? TOUR_FLIGHT_MS : FLIGHT_MS;
    this.flight = {
      start: performance.now() - (still ? duration : 0),
      duration,
      arc: isTour ? TOUR_ARC * this.camera.position.distanceTo(toPosition) : 0,
      turnFor: isTour && !still ? TOUR_TURN.ms : 0,
      fromTarget: this.controls.target.clone(),
      toTarget,
      fromPosition: this.camera.position.clone(),
      toPosition,
    };
  }

  /** The middle of something, on its ground. Null if it isn't in the city. */
  middleOf(spot: Spot): readonly [x: number, y: number, z: number] | null {
    const box = this.boxOf(spot);
    if (box === null) {
      return null;
    }
    // The middle of the box around a folder can lie outside of it.
    const isFolder = typeof spot === 'number' && this.store?.kinds[spot] === EntityKind.Dir;
    const heart = isFolder ? this.drawn?.layout.heart(spot) : undefined;
    return [heart?.x ?? box.x + box.width / 2, box.base, heart?.z ?? box.z + box.depth / 2];
  }

  /** Puts the camera somewhere, without a flight. */
  lookFrom(position: THREE.Vector3, target: THREE.Vector3): void {
    this.cameraMoved = true;
    this.flight = null;
    this.turnUntil = 0;
    this.camera.position.copy(position);
    this.controls.target.copy(target);
  }

  private fly(now: number): void {
    this.controls.autoRotate = now < this.turnUntil;
    if (this.opening !== null) {
      this.comeDown(now, this.opening);
    }
    if (this.flight === null) {
      return;
    }
    const { start, duration, arc, turnFor } = this.flight;
    const { fromTarget, toTarget, fromPosition, toPosition } = this.flight;
    const t = THREE.MathUtils.smoothstep(now, start, start + duration);
    this.controls.target.lerpVectors(fromTarget, toTarget, t);
    this.camera.position.lerpVectors(fromPosition, toPosition, t);
    this.camera.position.y += arc * 4 * t * (1 - t);
    if (t === 1) {
      this.flight = null;
      this.turnUntil = now + turnFor;
    }
  }

  /** A step of the first look. The city can still grow meanwhile, so its end is looked up each time. */
  private comeDown(now: number, start: number): void {
    const left = 1 - Math.max(0, now - start) / OPENING.ms;
    if (this.cameraMoved || left <= 0) {
      this.opening = null;
    }
    if (this.cameraMoved) {
      return;
    }
    const { target, position } = this.home();
    // Fast at first, and slower and slower towards the end.
    const further = 1 + (OPENING.from - 1) * Math.max(0, left) ** 3;
    this.controls.target.copy(target);
    this.camera.position.copy(position).sub(target).multiplyScalar(further).add(target);
  }

  private placeMarker(): void {
    const { selected } = this;
    const box = selected === null ? null : this.boxOf(selected);
    const folder =
      typeof selected === 'number' && this.store?.kinds[selected] === EntityKind.Dir
        ? selected
        : null;
    this.fence.show(
      folder === null || box === null || this.drawn === null
        ? []
        : borderOf(this.drawn.layout, folder),
      FLOOR,
    );
    this.outline.visible = box !== null && folder === null && !this.isHome;
    this.beam.visible = box !== null;
    this.ring.show(this.isHome ? box : null);
    if (box === null) {
      return;
    }
    const { x, z, width, depth, base, height } = box;
    this.outline.scale.set(width, height, depth);
    this.outline.position.set(x, base, z);
    // Above everything that stands on a directory.
    const top = folder === null ? base + height : (this.drawn?.layout.top[folder] ?? 0);
    // The middle of the box around a folder can lie outside of it.
    const middle = folder === null ? undefined : this.drawn?.layout.heart(folder);
    this.beam.position.set(middle?.x ?? x + width / 2, top, middle?.z ?? z + depth / 2);
  }

  /** The names for quarters, their sections and their buildings. */
  private nameables(): Nameable[] {
    if (this.camera.position.length() > ONE_NAME_FROM * (1 + this.spread)) {
      return [
        { at: new THREE.Vector3(0, BANK, 0), width: Infinity, name: () => 'Center', isSign: true },
      ];
    }
    const places = this.landmarks.places.filter(({ isDetail }) => isDetail !== true);
    const load = this.landmarks.find(LOAD)?.building;
    const names = this.ringbahn.labels.map((at): Nameable => ({
      at,
      width: 350, // like a large landmark, because it goes around all of them
      isSign: true,
      name: () => (load == null ? 'Ringbahn' : `Ringbahn: load ${displayName(load.summary, 20)}`),
    }));
    return names.concat(
      places.map((place): Nameable => {
        const { quarter, section, building, label } = place;
        const { x, z, width, depth, base, height } = place.box;
        return building === null || isGround(place)
          ? {
              // In front of what stands on it.
              at:
                label === undefined
                  ? new THREE.Vector3(x + width / 2, base, z + depth)
                  : new THREE.Vector3(label.x, label.y, label.z),
              // The names of the landmarks come first.
              width: section === null ? width * 3 : width,
              isSign: section === null,
              name: () =>
                building === null && section === null
                  ? quarter.name
                  : displayName(
                      building?.label ?? building?.name ?? section?.label ?? section?.name ?? '',
                      40,
                    ),
            }
          : {
              at:
                label === undefined
                  ? new THREE.Vector3(x + width / 2, base + height, z + depth / 2)
                  : new THREE.Vector3(label.x, label.y, label.z),
              width: width * 2, // a building is narrower than its name
              name: () => displayName(building.label ?? building.name, 40),
            };
      }),
    );
  }

  /** Lights up buildings to which something just happened. */
  highlight(rows: readonly number[], glow: Glow): void {
    for (const row of rows) {
      const box = this.boxOf(row);
      if (box !== null) {
        this.glows.light(
          String(row),
          { ...box, height: box.height * this.models.eaves(row) },
          glow,
          glow === 'started' && this.launch(row, box)
            ? CALL_SECONDS
            : this.rising.has(row)
              ? RISE_SECONDS
              : 0,
        );
      }
    }
  }

  /** Sends a light from the kernel to a program that starts. Returns whether there is one. */
  private launch(row: number, box: Box): boolean {
    const dome = this.landmarks.peak(KERNEL);
    return (
      dome !== null && !isStill() && this.launches.send(row, dome, box, performance.now() / 1000)
    );
  }

  private writeBox(row: number, { layout, boxes }: Drawn): void {
    // Where a model stands, there is no box. A folder is part of the ground.
    const isShown = this.drawn?.layout === layout && this.models.has(row);
    boxes.setBox(
      row,
      isShown || layout.buildings[row] === Building.Folder ? null : boxOf(layout, row),
    );
  }

  /** The color that a lens puts over a row, or null if it has its own colors. */
  private readonly paintOf = (row: number): THREE.Color | null => {
    if (this.lens === null) {
      return null;
    }
    const category = this.lens.category(row);
    if (category !== NONE) {
      return LENS_PAINTS[category % LENS_PAINTS.length] ?? null;
    }
    return this.store?.kinds[row] === EntityKind.Dir ? null : LENS_OTHER;
  };

  /** The light in the windows of a row, as the material wants it: the share of lit ones, plus how warm it is. */
  private readonly litOf = (row: number): number => {
    const { level, warmth } = this.lights.get(row) ?? { level: 0, warmth: 0 };
    return warmth + litShare(level);
  };

  private writeColor(row: number, { layout, boxes }: Drawn): void {
    const building = layout.buildings[row] ?? Building.Unknown;
    const paint = this.paintOf(row);
    this.color.copy(paint ?? WALLS[building] ?? LENS_OTHER);
    if (paint === null) {
      this.color.multiplyScalar(0.84 + 0.3 * ((row * 0.618) % 1)); // neighbors differ a little
    }
    const look = building + (paint === null ? 0 : PAINTED);
    const { level, warmth } = this.lights.get(row) ?? { level: 0, warmth: 0 };
    boxes.setColor(row, this.color, look + LIT_LEVEL * level + WARMTH * warmth);
  }

  /** Draws the ground again, if it changed. */
  private showGround(now: number): void {
    const { drawn, groundDrawn } = this;
    if (drawn === null || now < this.groundDue) {
      return;
    }
    const { layout, sheets } = drawn;
    if (this.isPaintStale) {
      this.isPaintStale = false;
      this.groundDue = now + GROUND_INTERVAL_MS;
      sheets.repaint(this.paintOf);
    }
    if (groundDrawn?.layout === layout && groundDrawn.changes === layout.groundChanges) {
      return;
    }
    sheets.show(layout, this.paintOf);
    this.parksWork ??= this.parks.draw(layout);
    this.areParksLate = true;
    this.groundDrawn = { layout, changes: layout.groundChanges };
    this.groundDue = now + GROUND_INTERVAL_MS;
    this.modelsStale = true; // and with them the lamps
  }

  /** Goes on with the trees and ponds, after the ground changed. */
  private plantOn(): void {
    const { drawn, parksWork } = this;
    if (drawn === null || parksWork === null) {
      return;
    }
    if (proceed(parksWork, SLICE_MS) !== null) {
      // Whatever changed in the meantime may have been missed.
      this.parksWork = this.areParksLate ? this.parks.draw(drawn.layout) : null;
      this.areParksLate = false;
    }
  }

  /** Chooses the models near the camera again, if it moved or the city changed. */
  private chooseModels(now: number): void {
    const { drawn } = this;
    if (drawn === null) {
      return;
    }
    const { layout } = drawn;
    this.shadowsStale =
      this.daylight.follow(this.camera, this.controls.target, this.extent) || this.shadowsStale;
    const moved = !this.chosenFrom.equals(this.camera.matrixWorld);
    if (now >= this.modelsDue && (moved || this.modelsStale || this.models.hasNews)) {
      this.chosenFrom.copy(this.camera.matrixWorld);
      const height = this.canvas.clientHeight;
      const moves = { now: now / 1000, gone: this.gone, rising: this.rising };
      const swapped = this.models.choose(
        layout,
        this.camera,
        height,
        this.paintOf,
        this.litOf,
        moves,
      );
      this.gone.clear();
      for (const row of swapped) {
        this.writeBox(row, drawn);
      }
      this.parks.leave(this.models.perHeight(this.camera, height), this.models.reach);
      this.lamps.show(layout, this.camera.position);
      this.shadowsStale ||= this.modelsStale || swapped.length > 0;
      this.modelsStale = false;
      // News right away means that there is no worker. Then the others follow with the next pictures.
      this.modelsDue = this.models.hasNews ? now : now + MODEL_INTERVAL_MS;
    }
    this.landmarks.look(this.camera);
    this.shadowsStale = this.river.look(this.camera) || this.shadowsStale;
    // Shadows grow with their houses.
    this.shadowsStale ||= now < this.risingUntil;
    if ((this.shadowsStale || this.landmarks.shadowsStale) && now >= this.shadowsDue) {
      this.shadowsStale = false;
      this.landmarks.shadowsStale = false;
      this.shadowsDue = now + SHADOW_INTERVAL_MS;
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  setQuality(quality: Quality): void {
    if (quality === this.quality) {
      return;
    }
    this.quality = quality;
    this.models.quality = quality;
    this.daylight.setShadows(quality.hasShadows);
    this.modelsStale = true;
    this.modelsDue = 0;
    this.resize();
  }

  /** What is under a screen point, or null. */
  pick(clientX: number, clientY: number): Spot | null {
    if (this.drawn === null) {
      return null;
    }
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const { ray } = this.raycaster;
    const file = pickRow(this.drawn.layout, ray);
    const place = this.landmarks.pick(ray);
    const nearest = Math.min(file?.distance ?? Infinity, place?.distance ?? Infinity);
    const line = this.ringbahn.pick(this.raycaster);
    if (line !== null && line < nearest && this.landmarks.find(LOAD) !== undefined) {
      return LOAD;
    }
    return place?.distance === nearest ? place.id : (file?.row ?? null);
  }

  /** Draws continuously. `beforeFrame` runs first; its time is that of performance.now(). */
  start(beforeFrame: (now: number) => void): void {
    this.renderer.setAnimationLoop((now) => {
      beforeFrame(now);
      this.fly(now);
      this.controls.update();
      // The city shows its own load, too. So it works less while nobody touches it.
      if (now - this.movedAt > QUIET_AFTER_MS && now - this.drawnAt < QUIET_INTERVAL_MS) {
        return;
      }
      // Only while the camera moves, one picture follows the other.
      if (now - this.movedAt > QUIET_AFTER_MS || this.drawn === null) {
        this.pictures.pause();
      } else if (this.pictures.add(now)) {
        this.onSlow?.();
      }
      this.drawnAt = now;
      this.glows.animate(now);
      setRiseTime(now);
      this.landmarks.animate(now);
      this.ringbahn.animate(now);
      this.fitRange();
      this.camera.updateMatrixWorld();
      this.paintOn();
      this.plantOn();
      this.showGround(now);
      this.chooseModels(now);
      this.roads.animate(now, this.startOfRoads(), this.camera, this.canvas.clientHeight);
      this.launches.animate(now, this.camera, this.canvas.clientHeight);
      // The beam keeps its size on screen, whatever the distance.
      const distance = this.camera.position.distanceTo(this.beam.position);
      this.beam.scale.set(distance * 0.003, distance * 0.12, distance * 0.003);
      this.drawn?.boxes.flush();
      this.renderer.render(this.scene, this.camera);
      if (this.drawn === null || this.store === null) {
        return;
      }
      if (now >= this.labelsDue) {
        const { names } = this.store;
        this.labels.choose(
          this.drawn.layout,
          this.store.kinds,
          this.nameables(),
          this.camera,
          (row) => displayName(names[row] ?? '', 40),
        );
        this.labelsDue = now + LABEL_INTERVAL_MS;
      }
      this.labels.place(this.camera);
    });
  }

  /** For measuring. */
  get modelCount(): string {
    return this.models.count;
  }

  /** For measuring. */
  get modelTriangles(): number {
    return this.models.triangles;
  }

  /** The size of the city, for everything that is measured by it. */
  private get extent(): number {
    return Math.max(CENTER.width, this.side);
  }

  /** How far apart the landmarks stand. */
  private get spread(): number {
    return this.terrain?.spread ?? 0;
  }

  /** Lays out the river, the Ringbahn and the land around the city. */
  private fitLand(): void {
    const { extent, isBuilt } = this;
    const terrain = this.terrain ?? new Terrain(0, 0, 0);
    this.river.show(terrain, extent * RIVER_REACHES);
    this.ringbahn.show(terrain);
    this.surroundings.show({ side: extent, terrain, isBuilt }, extent * LAND_REACHES);
  }

  /** Adapts the view to the size of the city, which can grow during a scan. */
  private fitCamera(): void {
    const { extent } = this;
    this.daylight.resize(extent);
    this.fitLand();
    this.controls.maxDistance = extent * 3;
    if (!this.cameraMoved && this.opening === null) {
      const { target, position } = this.home();
      this.controls.target.copy(target);
      this.camera.position.copy(position);
    }
  }

  /**
   * What the camera can see, from near to far. The city may be 600 or 10,000 units across. The further away the
   * near end is, the smaller the steps in which depth can be told apart, so it moves up with the camera.
   */
  private fitRange(): void {
    const near = Math.max(0.5, (this.camera.position.y - SKYLINE) / 2);
    const far = this.extent * 6;
    if (near !== this.camera.near || far !== this.camera.far) {
      this.camera.near = near;
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }
  }

  private resize(): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    // The ratio can change too: another screen, or a zoomed page.
    this.renderer.setPixelRatio(ratioFor(this.quality, width, height, window.devicePixelRatio));
    this.renderer.setSize(width, height, false);
    this.drawnAt = 0; // the canvas is empty now
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  }
}
