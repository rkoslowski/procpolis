import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';

import { Building, buildingOf } from '../layout/buildings';
import { BANK, CENTER, groundOf } from '../layout/center';
import { isGround, type CivicPlan } from '../layout/civic-layout';
import type { Road } from '../layout/roads';
import { boxOf, pickRow, type Box, type CityLayout } from '../layout/treemap';
import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { displayName } from '../sanitize/name';
import type { FsStore } from '../store/fs-store';
import { NONE, type LensView } from '../store/lens';
import { Daylight } from './daylight';
import { Glows, type Glow, type Light } from './glows';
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
import { Landmarks } from './landmarks';
import { Parks } from './parks';
import { Ring } from './ring';
import { Roads } from './roads';
import { Shine } from './shine';
import { Streets } from './streets';
import { Surroundings } from './surroundings';
import { Models } from './models';
import { Pieces } from './pieces';

/** Choosing labels looks at many directories; moving the chosen ones is cheap. */
const LABEL_INTERVAL_MS = 200;
/** How often the models near the camera are chosen again while it moves. */
const MODEL_INTERVAL_MS = 120;
const WALLS = FAR_WALLS.map((color) => new THREE.Color(color));
/** Buildings a lens has nothing to say about. */
const LENS_OTHER = new THREE.Color(0x8d8f94);
const LENS_PAINTS = LENS_COLORS.map((color) => new THREE.Color(color));
const MARKER = 0xffffff;
const FLIGHT_MS = 700;
/** Lower than this, the camera can stand next to the tallest tower. Above, nothing is close to it. */
const SKYLINE = 200;
/** How long the river is, compared with the city: it ends in the haze. */
const RIVER_REACHES = 5;
/** The same for the land around it. */
const LAND_REACHES = 12;
/** From this far away, the center has one name instead of one for each landmark. */
const ONE_NAME_FROM = 1500;
/** With more changed rows than this, one upload of the whole buffer beats many small ones. */
const MAX_UPDATE_RANGES = 2000;

/** Something to point at: a store row (a file or directory), or the id of a place in a quarter. */
export type Spot = number | string;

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
  readonly fromTarget: THREE.Vector3;
  readonly toTarget: THREE.Vector3;
  readonly fromPosition: THREE.Vector3;
  readonly toPosition: THREE.Vector3;
}

/**
 * The Three.js scene. One InstancedMesh draws the whole city in a single draw call: instance n is
 * store row n, a flat slab for a directory and a box with painted windows for a file. The alternative, one
 * Mesh per building, costs a draw call each and stops scaling at a few thousand buildings. Near the
 * camera, Models draws real buildings in place of the boxes (ADR 0033).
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
  private readonly roadStart = new THREE.Vector3();
  private readonly parks = new Parks(this.openBox, this.material);
  private readonly streets = new Streets();
  private readonly surroundings = new Surroundings();
  private readonly daylight: Daylight;
  /** Which building each row has. */
  private buildings = new Uint8Array(0);
  private modelsDue = 0;
  /** Where the camera was when the models were chosen, and whether anything else changed since. */
  private readonly chosenFrom = new THREE.Matrix4();
  private modelsStale = true;
  private readonly labels: Labels;
  private readonly landmarks = new Landmarks(this.unitBox);
  /** The river, the streets and the trees between the landmarks. */
  private readonly ground = new Pieces();
  private labelsDue = 0;
  private mesh: THREE.InstancedMesh | null = null;
  private layout: CityLayout | null = null;
  private store: FsStore | null = null;
  private readonly color = new THREE.Color();
  /** The light in the windows of the buildings whose program is running. */
  private lights: ReadonlyMap<number, Light> = new Map();
  /** Attributes that the next frame uploads completely. */
  private readonly uploadAll = new Set<THREE.InstancedBufferAttribute>();
  private side = 0;
  private cameraMoved = false;
  private flight: Flight | null = null;
  private lens: LensView | null = null;
  private selected: Spot | null = null;
  private isHome = false;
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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    this.daylight = new Daylight(this.renderer, this.scene);

    this.controls = new MapControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.zoomToCursor = true;
    this.controls.maxPolarAngle = Math.PI * 0.47;

    this.controls.addEventListener('start', () => {
      this.cameraMoved = true;
      this.flight = null;
    });
    this.outline.visible = false;
    this.beam.visible = false;
    this.scene.add(this.outline, this.beam, this.landmarks.group, this.ground.group);
    this.scene.add(
      this.models.group,
      this.parks.group,
      this.streets.group,
      this.surroundings.group,
      this.shine.group,
      this.glows.group,
      this.ring.mesh,
      this.roads.group,
    );
    this.fitCamera(); // facts can arrive before the first file

    window.addEventListener('resize', () => {
      this.resize();
    });
    this.resize();
  }

  /**
   * Shows the city. `changed` are the rows whose boxes are different since the last call, `touched` those
   * with any change; a new `layout` object replaces everything.
   */
  update(
    layout: CityLayout,
    store: FsStore,
    changed: readonly number[],
    touched: readonly number[],
  ): void {
    const previous = this.layout;
    this.layout = layout;
    this.store = store;
    this.modelsStale = true;
    if (layout !== previous || changed.length > 0) {
      this.parks.show(layout);
      this.streets.show(layout);
      this.shine.show(layout, this.lights);
    }
    if (layout.side !== this.side) {
      this.side = layout.side;
      this.fitCamera();
    }
    this.fitLand();
    const capacity = this.mesh?.instanceMatrix.count ?? 0;
    if (this.mesh === null || layout !== previous || store.rowCount > capacity) {
      this.rebuild(store.rowCount);
      return;
    }
    this.mesh.count = store.rowCount;
    for (const row of changed) {
      this.writeBox(this.mesh, row);
    }
    this.upload(this.mesh.instanceMatrix, changed);
    // A new name can make another building of a file without moving it.
    for (const row of touched) {
      this.buildings[row] = buildingOf(store, row);
    }
    this.recolor(touched);
    this.recolor(changed);
    this.placeMarker();
  }

  /** Colors the city by a lens, or by file size if it is null. */
  setLens(lens: LensView | null): void {
    this.lens = lens;
    this.recolor(Array.from({ length: this.store?.rowCount ?? 0 }, (_, row) => row));
  }

  /** Gives rows their color again after something other than their box changed. */
  recolor(rows: readonly number[]): void {
    const { mesh } = this;
    if (mesh === null) {
      return;
    }
    // Those that aren't drawn yet get their color when they are.
    const drawn = rows.filter((row) => row < mesh.count);
    for (const row of drawn) {
      this.writeColor(mesh, row);
    }
    this.uploadColors(mesh, drawn);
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
    if (changed.length > 0 && this.layout !== null) {
      this.shine.show(this.layout, this.lights);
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
  showPlaces(plan: CivicPlan): void {
    this.landmarks.show(plan);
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
    const box = this.layout === null ? null : boxOf(this.layout, spot);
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

  /** Moves the camera to something. It keeps its direction of view. */
  flyTo(spot: Spot): void {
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
    this.flyFrom(toTarget, toTarget.clone().addScaledVector(direction, distance));
  }

  private flyFrom(toTarget: THREE.Vector3, toPosition: THREE.Vector3): void {
    this.cameraMoved = true;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.flight = {
      start: performance.now() - (still ? FLIGHT_MS : 0),
      fromTarget: this.controls.target.clone(),
      toTarget,
      fromPosition: this.camera.position.clone(),
      toPosition,
    };
  }

  /** Puts the camera somewhere, without a flight. */
  lookFrom(position: THREE.Vector3, target: THREE.Vector3): void {
    this.cameraMoved = true;
    this.flight = null;
    this.camera.position.copy(position);
    this.controls.target.copy(target);
  }

  private fly(now: number): void {
    if (this.flight === null) {
      return;
    }
    const { start, fromTarget, toTarget, fromPosition, toPosition } = this.flight;
    const t = THREE.MathUtils.smoothstep(now, start, start + FLIGHT_MS);
    this.controls.target.lerpVectors(fromTarget, toTarget, t);
    this.camera.position.lerpVectors(fromPosition, toPosition, t);
    if (t === 1) {
      this.flight = null;
    }
  }

  private placeMarker(): void {
    const { selected } = this;
    const box = selected === null ? null : this.boxOf(selected);
    this.outline.visible = box !== null && !this.isHome;
    this.beam.visible = box !== null;
    this.ring.show(this.isHome ? box : null);
    if (box === null) {
      return;
    }
    const { x, z, width, depth, base, height } = box;
    this.outline.scale.set(width, height, depth);
    this.outline.position.set(x, base, z);
    // Above everything that stands on a directory.
    const top = typeof selected === 'number' ? (this.layout?.top[selected] ?? 0) : base + height;
    this.beam.position.set(x + width / 2, top, z + depth / 2);
  }

  /** The names for quarters, their sections and their buildings. */
  private nameables(): Nameable[] {
    if (this.camera.position.length() > ONE_NAME_FROM) {
      return [{ at: new THREE.Vector3(0, BANK, 0), width: Infinity, name: () => 'Center' }];
    }
    const places = this.landmarks.places.filter(({ isDetail }) => isDetail !== true);
    return places.map((place): Nameable => {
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
    });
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
        );
      }
    }
  }

  /** Allocates the instances anew, with room for a quarter more, and writes all of them. */
  private rebuild(rowCount: number): void {
    if (this.mesh !== null) {
      this.scene.remove(this.mesh);
      this.mesh.dispose(); // frees the instance buffers; the material is shared
      this.mesh.geometry.dispose();
    }
    this.glows.clear();
    const capacity = Math.ceil(rowCount * 1.25);
    // A copy, because the attribute `look` belongs to this mesh alone.
    const box = this.openBox.clone();
    box.setAttribute('look', new THREE.InstancedBufferAttribute(new Uint16Array(capacity), 1));
    const mesh = new THREE.InstancedMesh(box, this.material, capacity);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.buildings = new Uint8Array(capacity);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    mesh.count = rowCount;
    // Three.js would compute the bounds from every instance; the city always fills its square.
    mesh.frustumCulled = false;
    for (let row = 0; row < rowCount; row++) {
      this.buildings[row] = this.store === null ? Building.Unknown : buildingOf(this.store, row);
      this.writeBox(mesh, row);
      this.writeColor(mesh, row);
    }
    this.mesh = mesh;
    this.scene.add(mesh);
    this.placeMarker();
    this.labelsDue = 0;
  }

  private writeBox(mesh: THREE.InstancedMesh, row: number): void {
    const layout = this.layout;
    if (layout === null) {
      return;
    }
    // A 4x4 matrix in column order that only scales and moves. Writing it directly takes a
    // fraction of the time of Matrix4.compose(), which also handles rotation.
    const matrices = mesh.instanceMatrix.array;
    const m = row * 16;
    if (this.models.has(row)) {
      matrices.fill(0, m, m + 15); // a model stands in its place
      matrices[m + 15] = 1;
      return;
    }
    matrices[m] = layout.width[row] ?? 0;
    matrices[m + 5] = layout.height[row] ?? 0;
    matrices[m + 10] = layout.depth[row] ?? 0;
    matrices[m + 12] = layout.x[row] ?? 0;
    matrices[m + 13] = layout.base[row] ?? 0;
    matrices[m + 14] = layout.z[row] ?? 0;
    matrices[m + 15] = 1;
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
    return this.buildings[row] === Building.Folder ? null : LENS_OTHER;
  };

  /** The light in the windows of a row, as the material wants it: the share of lit ones, plus how warm it is. */
  private readonly litOf = (row: number): number => {
    const { level, warmth } = this.lights.get(row) ?? { level: 0, warmth: 0 };
    return warmth + litShare(level);
  };

  private writeColor(mesh: THREE.InstancedMesh, row: number): void {
    const building = this.buildings[row] ?? Building.Unknown;
    const paint = this.paintOf(row);
    this.color.copy(paint ?? WALLS[building] ?? LENS_OTHER);
    if (paint === null) {
      // Deeper directories are lighter. Neighboring houses differ a little.
      const base = this.layout?.base[row] ?? 0;
      const share = building === Building.Folder ? Math.min(1, base / 6) : (row * 0.618) % 1;
      this.color.multiplyScalar(0.84 + 0.3 * share);
    }
    if (mesh.instanceColor !== null) {
      this.color.toArray(mesh.instanceColor.array, row * 3);
    }
    const look = building + (paint === null ? 0 : PAINTED);
    const { level, warmth } = this.lights.get(row) ?? { level: 0, warmth: 0 };
    mesh.geometry.getAttribute('look').setX(row, look + LIT_LEVEL * level + WARMTH * warmth);
  }

  private uploadColors(mesh: THREE.InstancedMesh, rows: readonly number[]): void {
    this.upload(mesh.instanceColor, rows);
    this.upload(mesh.geometry.getAttribute('look') as THREE.InstancedBufferAttribute, rows);
    if (rows.some((row) => this.models.has(row))) {
      this.models.repaint(this.paintOf, this.litOf);
    }
  }

  /** Chooses the models near the camera again, if it moved or the city changed. */
  private chooseModels(now: number): void {
    const { mesh, layout } = this;
    if (mesh === null || layout === null) {
      return;
    }
    let shadows = this.daylight.follow(this.camera, this.controls.target, this.extent);
    const moved = !this.chosenFrom.equals(this.camera.matrixWorld);
    if (now >= this.modelsDue && (moved || this.modelsStale)) {
      this.chosenFrom.copy(this.camera.matrixWorld);
      const height = this.canvas.clientHeight;
      const swapped = this.models.choose(
        layout,
        this.buildings,
        this.camera,
        height,
        this.paintOf,
        this.litOf,
      );
      for (const row of swapped) {
        this.writeBox(mesh, row);
      }
      this.upload(mesh.instanceMatrix, swapped);
      this.parks.leave(Models.perHeight(this.camera, height), this.models.reach);
      this.streets.light(this.camera.position);
      shadows ||= this.modelsStale || swapped.length > 0;
      this.modelsStale = false;
      this.modelsDue = now + MODEL_INTERVAL_MS;
    }
    this.landmarks.look(this.camera);
    shadows = this.ground.setDetailed(this.camera.position.y < SKYLINE) || shadows;
    if (shadows || this.landmarks.shadowsStale) {
      this.landmarks.shadowsStale = false;
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  /** Sends the given rows to the GPU with the next frame, or everything if there are many. */
  private upload(attribute: THREE.InstancedBufferAttribute | null, rows: readonly number[]): void {
    if (attribute === null || rows.length === 0) {
      return;
    }
    attribute.needsUpdate = true;
    if (attribute.updateRanges.length + rows.length > MAX_UPDATE_RANGES) {
      this.uploadAll.add(attribute);
    }
    if (this.uploadAll.has(attribute)) {
      attribute.clearUpdateRanges(); // no range means the whole buffer
      return;
    }
    for (const row of rows) {
      // Three.js merges neighboring ranges itself.
      attribute.addUpdateRange(row * attribute.itemSize, attribute.itemSize);
    }
  }

  /** What is under a screen point, or null. */
  pick(clientX: number, clientY: number): Spot | null {
    if (this.layout === null) {
      return null;
    }
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const { ray } = this.raycaster;
    const file = pickRow(this.layout, ray);
    const place = this.landmarks.pick(ray);
    const nearest = Math.min(file?.distance ?? Infinity, place?.distance ?? Infinity);
    return place?.distance === nearest ? place.id : (file?.row ?? null);
  }

  /** Draws continuously. `beforeFrame` runs first; its time is that of performance.now(). */
  start(beforeFrame: (now: number) => void): void {
    this.renderer.setAnimationLoop((now) => {
      beforeFrame(now);
      this.glows.animate(now);
      this.landmarks.animate(now);
      this.fly(now);
      this.controls.update();
      this.fitRange();
      this.camera.updateMatrixWorld();
      this.chooseModels(now);
      this.roads.animate(now, this.startOfRoads(), this.camera, this.canvas.clientHeight);
      // The beam keeps its size on screen, whatever the distance.
      const distance = this.camera.position.distanceTo(this.beam.position);
      this.beam.scale.set(distance * 0.003, distance * 0.12, distance * 0.003);
      this.renderer.render(this.scene, this.camera);
      this.uploadAll.clear();
      if (this.layout === null || this.store === null) {
        return;
      }
      if (now >= this.labelsDue) {
        const { names } = this.store;
        this.labels.choose(this.layout, this.store.kinds, this.nameables(), this.camera, (row) =>
          displayName(names[row] ?? '', 40),
        );
        this.labelsDue = now + LABEL_INTERVAL_MS;
      }
      this.labels.place(this.camera);
    });
  }

  /** For measuring. */
  get modelTriangles(): number {
    return this.models.triangles;
  }

  /** The size of the city, for everything that is measured by it. */
  private get extent(): number {
    return Math.max(CENTER.width, this.side + CENTER.depth);
  }

  /** Adapts the land around the city to the ground that is built on. */
  private fitLand(): void {
    const { system, own } = this.layout?.halves ?? { system: null, own: null };
    this.surroundings.show(
      {
        side: Math.max(CENTER.width, this.side),
        north: system?.z ?? CENTER.z,
        south: own === null ? CENTER.z + CENTER.depth : own.z + own.depth,
      },
      this.extent * LAND_REACHES,
    );
  }

  /** Adapts the view to the size of the city, which can grow during a scan. */
  private fitCamera(): void {
    const { extent } = this;
    this.daylight.resize(extent);
    this.fitLand();
    this.ground.show(groundOf(extent * RIVER_REACHES), () => null);
    this.controls.maxDistance = extent * 3;
    if (!this.cameraMoved) {
      // Low over the files in front, with all landmarks in view.
      this.controls.target.set(0, 0, -20);
      this.camera.position.set(0, 210, 430);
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
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  }
}
