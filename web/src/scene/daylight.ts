import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

// Sun, sky and haze. The city can be 50 or 10,000 units across, so everything here follows its size.

/** An afternoon in spring: the sun stands in the southwest, so fronts are lit and cast long shadows. */
const SUN = new THREE.Vector3(-0.52, 0.62, 0.6).normalize();
const SHADOW_SIZE = 4096;
const HAZE = '#c3cfd8';

export class Daylight {
  readonly group = new THREE.Group();
  readonly fog = new THREE.FogExp2(HAZE, 0);
  private readonly sun = new THREE.DirectionalLight('#fff1dc', 3.9);
  private readonly sky = Daylight.makeSky(true);
  private readonly land = new THREE.Mesh(
    new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: '#7d8568' }),
  );
  /** What the shadow map covers at the moment. */
  private covered = '';

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.86;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // The sun stands still, so shadows are only drawn again when something else moves.
    renderer.shadowMap.autoUpdate = false;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
    // A warm fill, as if from sunlit walls. It takes the blue out of the shadows.
    const fill = new THREE.HemisphereLight('#ffeedd', '#a08d74', 0.85);
    this.group.add(this.sun, this.sun.target, fill, this.sky, this.land);

    // What windows mirror: the sky, and a dull ground.
    const mirrored = new THREE.Scene();
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(100, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#3b3835', side: THREE.DoubleSide }),
    );
    ground.position.y = -6;
    mirrored.add(Daylight.makeSky(false), ground);
    const generator = new THREE.PMREMGenerator(renderer);
    scene.environment = generator.fromScene(mirrored, 0, 0.5, 6000).texture;
    scene.environmentIntensity = 0.55;
    generator.dispose();
    scene.fog = this.fog;
    scene.add(this.group);
  }

  private static makeSky(disc: boolean): Sky {
    const sky = new Sky();
    sky.scale.setScalar(5000);
    sky.frustumCulled = false;
    // The sky of three.js is made for another exposure.
    sky.material.fragmentShader = sky.material.fragmentShader.replace(
      'gl_FragColor = vec4( texColor, 1.0 );',
      'gl_FragColor = vec4( texColor * 0.42, 1.0 );',
    );
    const values: Readonly<Record<string, number>> = {
      turbidity: 3.5,
      rayleigh: 1.5,
      mieCoefficient: 0.004,
      mieDirectionalG: 0.8,
      cloudCoverage: 0.42,
      cloudDensity: 0.45,
      showSunDisc: disc ? 1 : 0,
    };
    for (const [name, value] of Object.entries(values)) {
      const uniform = sky.material.uniforms[name];
      if (uniform) {
        uniform.value = value;
      }
    }
    (sky.material.uniforms.sunPosition?.value as THREE.Vector3).copy(SUN);
    return sky;
  }

  /** Adapts to the size of the city. */
  resize(extent: number): void {
    this.fog.density = 0.3 / extent;
    this.land.scale.setScalar(extent * 12);
    this.land.position.y = -extent / 500;
  }

  /**
   * Moves the shadow map to where the camera looks: sharp from close by, wide from far away. It moves in
   * steps, so the edges of shadows don't crawl. Returns whether shadows have to be drawn again.
   */
  follow(camera: THREE.Camera, target: THREE.Vector3, extent: number): boolean {
    this.sky.position.copy(camera.position);
    const reach = THREE.MathUtils.clamp(camera.position.distanceTo(target) * 1.1, 30, extent * 1.1);
    const half = 2 ** (Math.ceil(Math.log2(reach) * 2) / 2);
    const step = half / 6;
    const x = Math.round(target.x / step) * step;
    const z = Math.round(target.z / step) * step;
    const covered = [half, x, z].join();
    if (covered === this.covered) {
      return false;
    }
    this.covered = covered;
    const view = this.sun.shadow.camera;
    Object.assign(view, {
      left: -half,
      right: half,
      top: half,
      bottom: -half,
      near: 1,
      far: half * 6,
    });
    view.updateProjectionMatrix();
    this.sun.shadow.normalBias = half / 1500;
    this.sun.shadow.bias = -0.0002;
    this.sun.target.position.set(x, 0, z);
    this.sun.position
      .copy(SUN)
      .multiplyScalar(half * 3)
      .add(this.sun.target.position);
    return true;
  }
}
