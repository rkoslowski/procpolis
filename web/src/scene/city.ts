import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';

import { isGround, type CivicPlan } from '../layout/civic-layout';
import { PeopleLayout, personSpot, processOf, type Crowd, type Square } from '../layout/people';
import { boxOf, pickRow, type Box, type CityLayout } from '../layout/treemap';
import { EntityKind } from '../protocol/generated/procpolis/proto/entity-kind.js';
import { displayName } from '../sanitize/name';
import type { FsStore } from '../store/fs-store';
import { NONE, type LensView } from '../store/lens';
import type { PeopleView } from '../store/people-lens';
import type { ProcessStore } from '../store/processes';
import { processName } from '../ui/process';
import { LENS_COLORS } from './heat';
import { Labels, type Nameable } from './labels';
import { Landmarks } from './landmarks';
import { People } from './people';
import { Streaks } from './streaks';

const BACKGROUND = 0x0b1020;
/** Choosing labels looks at many directories; moving the chosen ones is cheap. */
const LABEL_INTERVAL_MS = 200;
/** Buildings at least this tall get the warmest color. */
const TALLEST = 45;
/** How long a building stays lit after something happened to it. */
const GLOW_MS = 1500;
/** And how. Above 1 is brighter than white. */
const GLOWS = {
  changed: new THREE.Color(2.5, 2.5, 2.5),
  started: new THREE.Color(0.9, 2.2, 3.2),
  endedWell: new THREE.Color(0.6, 2.8, 1.1),
  failed: new THREE.Color(4, 0.4, 0.3),
} as const;
export type Glow = keyof typeof GLOWS;
/** Where the streaks of light come from: the kernel. */
const KERNEL = 'kernel/';
/** Buildings a lens has nothing to say about. */
const LENS_OTHER = 0x2b3350;
const MARKER = 0xffffff;
const FLIGHT_MS = 700;
/** With more changed rows than this, one upload of the whole buffer beats many small ones. */
const MAX_UPDATE_RANGES = 2000;

/**
 * Something to point at: a store row (a file or directory), or the id of a place in a quarter or of
 * a person (personSpot).
 */
export type Spot = number | string;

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
 * store row n, a flat slab for a directory and a tower for a file. The alternative, one Mesh per
 * building, costs a draw call each and stops scaling at a few thousand buildings.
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
  private readonly material = new THREE.MeshStandardMaterial({ roughness: 0.6 });
  private readonly labels: Labels;
  private readonly landmarks = new Landmarks(this.unitBox);
  private readonly people = new People();
  private readonly streaks = new Streaks();
  private readonly peopleLayout = new PeopleLayout();
  private processes: ProcessStore | null = null;
  private labelsDue = 0;
  private mesh: THREE.InstancedMesh | null = null;
  private layout: CityLayout | null = null;
  private store: FsStore | null = null;
  private readonly color = new THREE.Color();
  /** When each lit building goes back to normal, soonest first. */
  private readonly glows = new Map<number, { readonly until: number; readonly glow: Glow }>();
  /** Attributes that the next frame uploads completely. */
  private readonly uploadAll = new Set<THREE.InstancedBufferAttribute>();
  private side = 0;
  private cameraMoved = false;
  private flight: Flight | null = null;
  private lens: LensView | null = null;
  private selected: Spot | null = null;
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

    this.scene.background = new THREE.Color(BACKGROUND);
    this.scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x202030, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(80, 160, 60);
    this.scene.add(sun);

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
    this.scene.add(this.outline, this.beam, this.landmarks.group, this.people.group);
    this.scene.add(this.streaks.mesh);
    this.landmarks.group.scale.setScalar(this.extent); // facts can arrive before the first file

    window.addEventListener('resize', () => {
      this.resize();
    });
    this.resize();
  }

  /**
   * Shows the city. `changed` are the rows whose boxes are different since the last call; a new
   * `layout` object replaces everything.
   */
  update(layout: CityLayout, store: FsStore, changed: readonly number[]): void {
    const previous = this.layout;
    this.layout = layout;
    this.store = store;
    if (layout.side !== this.side) {
      this.side = layout.side;
      this.landmarks.group.scale.setScalar(this.extent);
      this.fitCamera();
    }
    const capacity = this.mesh?.instanceMatrix.count ?? 0;
    if (this.mesh === null || layout !== previous || store.rowCount > capacity) {
      this.rebuild(store.rowCount);
      return;
    }
    this.mesh.count = store.rowCount;
    for (const row of changed) {
      this.writeBox(this.mesh, row);
      this.writeColor(this.mesh, row);
    }
    this.upload(this.mesh.instanceMatrix, changed);
    this.upload(this.mesh.instanceColor, changed);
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
    this.upload(mesh.instanceColor, drawn);
  }

  /** Shows the quarters next to the files. */
  showPlaces(plan: CivicPlan): void {
    this.landmarks.show(plan);
    this.placeMarker();
  }

  /**
   * Puts everyone where they belong. To be called again after update() and showPlaces(), which can
   * move the ground they stand on.
   */
  showPeople({ atHome }: Crowd, processes: ProcessStore, view: PeopleView | null): void {
    this.processes = processes;
    const squares: Square[] = [];
    for (const [row, people] of atHome) {
      const box = this.boxOf(row);
      if (box !== null) {
        squares.push({ key: this.store?.ids[row] ?? 0, box, people });
      }
    }
    for (const place of this.landmarks.places) {
      const people = place.building === null ? place.section?.people : undefined;
      if (people !== undefined) {
        squares.push({ key: place.id, box: this.landmarks.worldBox(place), people });
      }
    }
    this.people.show(this.peopleLayout.place(squares, processes), processes, view);
    this.placeMarker();
  }

  /** Marks something, or nothing. */
  select(spot: Spot | null): void {
    this.selected = spot;
    this.placeMarker();
  }

  /** The box of something, or null if it isn't in the city. */
  private boxOf(spot: Spot): Box | null {
    const person = processOf(spot);
    if (person !== null) {
      return this.people.find(person);
    }
    if (typeof spot === 'string') {
      const place = this.landmarks.find(spot);
      return place === undefined ? null : this.landmarks.worldBox(place);
    }
    const box = this.layout === null ? null : boxOf(this.layout, spot);
    return box === null || box.width === 0 ? null : box;
  }

  /** How far away the camera has to be for a good view of something. */
  private viewDistance(spot: Spot, { width, depth, height }: Box): number {
    if (processOf(spot) !== null) {
      return height * 12;
    }
    const size = Math.max(width, depth);
    const place = typeof spot === 'string' ? this.landmarks.find(spot) : undefined;
    const isFlat =
      typeof spot === 'string'
        ? place !== undefined && isGround(place)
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
    const distance = this.viewDistance(spot, box);
    const toTarget = new THREE.Vector3(
      box.x + box.width / 2,
      // The towers in the quarters are so tall that their middle is what to look at.
      box.base + (typeof spot === 'string' ? box.height / 2 : 0),
      box.z + box.depth / 2,
    );
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    this.cameraMoved = true;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.flight = {
      start: performance.now() - (still ? FLIGHT_MS : 0),
      fromTarget: this.controls.target.clone(),
      toTarget,
      fromPosition: this.camera.position.clone(),
      toPosition: toTarget.clone().addScaledVector(direction, distance),
    };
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
    this.outline.visible = box !== null;
    this.beam.visible = box !== null;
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

  /** The names for quarters, their sections and their buildings, and for people. */
  private nameables(): Nameable[] {
    const people = this.people.all.map(({ id, box }): Nameable => {
      const { x, z, width, depth, base, height } = box;
      return {
        at: new THREE.Vector3(x + width / 2, base + height * 1.15, z + depth / 2),
        width: height * 1.5,
        name: () => {
          const process = this.processes?.byId.get(id);
          return process === undefined ? '' : processName(process);
        },
      };
    });
    const places = this.landmarks.places.map((place): Nameable => {
      const { x, z, width, depth, base, height } = this.landmarks.worldBox(place);
      const { quarter, section, building } = place;
      return building === null || isGround(place)
        ? {
            // In front of what stands on it.
            at: new THREE.Vector3(x + width / 2, base, z + depth),
            width,
            name: () =>
              building === null ? (section?.name ?? quarter.name) : displayName(building.name, 40),
          }
        : {
            at: new THREE.Vector3(x + width / 2, base + height, z + depth / 2),
            width: width * 2, // a building is narrower than its name
            name: () => displayName(building.name, 40),
          };
    });
    return [...places, ...people];
  }

  /** Sends light from the kernel to the first of these that is in the city. */
  strike(spots: readonly Spot[], count: number, now: number): void {
    const from = this.boxOf(KERNEL);
    const to = spots.map((spot) => this.boxOf(spot)).find((box) => box !== null);
    if (from !== null && to !== undefined) {
      const roof = ({ x, z, width, depth, base, height }: Box): THREE.Vector3 =>
        new THREE.Vector3(x + width / 2, base + height, z + depth / 2);
      const width = this.extent * 0.0012 * Math.min(4, Math.sqrt(count));
      this.streaks.add(roof(from), roof(to), width, now);
    }
  }

  /** Lights up buildings to which something just happened. */
  highlight(rows: readonly number[], now: number, glow: Glow = 'changed'): void {
    if (this.mesh === null) {
      return;
    }
    for (const row of rows) {
      // Deleting first moves the row to the end, so the map stays ordered by time.
      this.glows.delete(row);
      this.glows.set(row, { until: now + GLOW_MS, glow });
      this.writeColor(this.mesh, row);
    }
    this.upload(this.mesh.instanceColor, rows);
  }

  /** Allocates the instances anew, with room for a quarter more, and writes all of them. */
  private rebuild(rowCount: number): void {
    if (this.mesh !== null) {
      this.scene.remove(this.mesh);
      this.mesh.dispose(); // frees the instance buffers; geometry and material are shared
    }
    this.glows.clear();
    const capacity = Math.ceil(rowCount * 1.25);
    const mesh = new THREE.InstancedMesh(this.unitBox, this.material, capacity);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    mesh.count = rowCount;
    // Three.js would compute the bounds from every instance; the city always fills its square.
    mesh.frustumCulled = false;
    for (let row = 0; row < rowCount; row++) {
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
    matrices[m] = layout.width[row] ?? 0;
    matrices[m + 5] = layout.height[row] ?? 0;
    matrices[m + 10] = layout.depth[row] ?? 0;
    matrices[m + 12] = layout.x[row] ?? 0;
    matrices[m + 13] = layout.base[row] ?? 0;
    matrices[m + 14] = layout.z[row] ?? 0;
    matrices[m + 15] = 1;
  }

  private writeColor(mesh: THREE.InstancedMesh, row: number): void {
    const category = this.lens?.category(row) ?? NONE;
    const lit = this.glows.get(row);
    if (lit !== undefined) {
      this.color.copy(GLOWS[lit.glow]);
    } else if (category !== NONE) {
      this.color.setHex(LENS_COLORS[category % LENS_COLORS.length] ?? MARKER);
    } else if (this.store?.kinds[row] === EntityKind.Dir) {
      // Deeper directories stand higher and are lighter.
      const base = this.layout?.base[row] ?? 0;
      this.color.setHSL(0.61, 0.35, Math.min(0.4, 0.12 + 0.05 * base));
    } else if (this.lens !== null) {
      this.color.setHex(LENS_OTHER);
    } else {
      const t = Math.min(1, (this.layout?.height[row] ?? 0) / TALLEST);
      this.color.setHSL(0.6 - 0.52 * t, 0.65, 0.5 + 0.1 * t);
    }
    if (mesh.instanceColor !== null) {
      this.color.toArray(mesh.instanceColor.array, row * 3);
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

  private fadeGlow(now: number): void {
    const done: number[] = [];
    for (const [row, { until }] of this.glows) {
      if (until > now) {
        break;
      }
      this.glows.delete(row);
      done.push(row);
    }
    if (this.mesh !== null && done.length > 0) {
      for (const row of done) {
        this.writeColor(this.mesh, row);
      }
      this.upload(this.mesh.instanceColor, done);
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
    const person = this.people.pick(ray);
    const nearest = Math.min(file?.distance ?? Infinity, place?.distance ?? Infinity);
    if (person !== null && person.distance <= nearest) {
      return personSpot(person.id);
    }
    return place?.distance === nearest ? place.id : (file?.row ?? null);
  }

  /** Draws continuously. `beforeFrame` runs first; its time is that of performance.now(). */
  start(beforeFrame: (now: number) => void): void {
    this.renderer.setAnimationLoop((now) => {
      beforeFrame(now);
      this.fadeGlow(now);
      this.landmarks.animate(now);
      this.streaks.animate(now);
      this.fly(now);
      this.controls.update();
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

  /** The size of the city, for everything that is measured by it. */
  private get extent(): number {
    return Math.max(40, this.side);
  }

  /** Adapts the view to the size of the city, which can grow during a scan. */
  private fitCamera(): void {
    const distance = this.extent;
    // The city may be 50 or 10,000 units across, so the view range follows its size.
    this.camera.near = distance / 5000;
    this.camera.far = distance * 6;
    this.camera.updateProjectionMatrix();
    this.controls.maxDistance = distance * 3;
    if (!this.cameraMoved) {
      this.controls.target.set(0, 0, 0);
      this.camera.position.set(0, distance * 0.95, distance * 0.8);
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
