import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

import { AFTERNOON, daytimeAt } from '../layout/daytime';
import { DAY } from './kit/material';

// Sun, sky and haze. The city can be 50 or 10,000 units across, so everything here follows its size.

const SHADOW_SIZE = 4096;
/** Colors by day, with the sun at the horizon, and at night. */
const SUN = { high: new THREE.Color('#fff1dc'), low: new THREE.Color('#ff9550'), strength: 3.9 };
const MOON = { color: new THREE.Color('#9fb9ff'), strength: 1.7 };
const HAZE = {
  day: new THREE.Color('#c3cfd8'),
  low: new THREE.Color('#c99c86'),
  night: new THREE.Color('#141d36'),
};
/** A warm fill, as if from sunlit walls, which takes the blue out of the shadows. Blue only at night. */
const FILL = {
  day: [new THREE.Color('#ffeedd'), new THREE.Color('#a08d74'), 0.85],
  night: [new THREE.Color('#6f8fd6'), new THREE.Color('#39456b'), 1.1],
} as const;
/** The sun and the shadows move in steps of so many hours: drawing all shadows takes time. */
const STEP = 0.1;

export class Daylight {
  readonly group = new THREE.Group();
  readonly fog = new THREE.FogExp2(HAZE.day, 0);
  /** The sun, or the moon at night. */
  private readonly sun = new THREE.DirectionalLight();
  private readonly fill = new THREE.HemisphereLight();
  private readonly from = new THREE.Vector3();
  private readonly sky = Daylight.makeSky(true, this.fog.color);
  /** What windows mirror: the sky, and a dull ground. */
  private readonly mirrored = new THREE.Scene();
  private readonly mirroredSky = Daylight.makeSky(false, this.fog.color);
  private readonly generator: THREE.PMREMGenerator;
  private mirror: THREE.WebGLRenderTarget | null = null;
  private hour = NaN;
  private readonly land = new THREE.Mesh(
    new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: '#7d8568' }),
  );
  /** What the shadow map covers at the moment. */
  private covered = '';

  constructor(
    renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
  ) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.86;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // Shadows are only drawn again when something has moved.
    renderer.shadowMap.autoUpdate = false;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
    this.land.position.y = -1.5; // well below the lowest folders, or they would flicker from far away
    this.group.add(this.sun, this.sun.target, this.fill, this.sky, this.land);

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(100, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#3b3835', side: THREE.DoubleSide }),
    );
    ground.position.y = -6;
    this.mirrored.add(this.mirroredSky, ground);
    this.generator = new THREE.PMREMGenerator(renderer);
    scene.environmentIntensity = 0.55;
    scene.fog = this.fog;
    scene.add(this.group);
    this.setHour(AFTERNOON);
  }

  /** Moves the sun to where it stands at that hour, from 0 to 24, and changes all light with it. */
  setHour(wanted: number): void {
    const hour = Math.round(wanted / STEP) * STEP;
    if (hour === this.hour) {
      return;
    }
    this.hour = hour;
    const { from, sun, isNight, strength, day, low } = daytimeAt(hour);
    DAY.value = day;
    this.from.set(...from);
    this.sun.color.copy(isNight ? MOON.color : SUN.high);
    if (!isNight) {
      this.sun.color.lerp(SUN.low, low);
    }
    this.sun.intensity = strength * (isNight ? MOON.strength : SUN.strength);
    const [above, below, bright] = FILL.night;
    this.fill.color.copy(above).lerp(FILL.day[0], day);
    this.fill.groundColor.copy(below).lerp(FILL.day[1], day);
    this.fill.intensity = THREE.MathUtils.lerp(bright, FILL.day[2], day);
    this.fog.color
      .copy(HAZE.day)
      .lerp(HAZE.low, low)
      .lerp(HAZE.night, 1 - day);
    for (const { material } of [this.sky, this.mirroredSky]) {
      (material.uniforms.sunPosition?.value as THREE.Vector3).set(...sun);
    }
    this.mirror?.dispose();
    this.mirror = this.generator.fromScene(this.mirrored, 0, 0.5, 6000);
    this.scene.environment = this.mirror.texture;
    this.covered = ''; // the shadows point elsewhere now
  }

  private static makeSky(disc: boolean, haze: THREE.Color): Sky {
    const sky = new Sky();
    sky.scale.setScalar(5000);
    sky.frustumCulled = false;
    // The sky of three.js is made for another exposure.
    sky.material.fragmentShader = sky.material.fragmentShader.replace(
      'gl_FragColor = vec4( texColor, 1.0 );',
      // And at night, it is black. That of a city never is.
      'gl_FragColor = vec4( texColor * 0.42 + ( 1.0 - day ) * mix( vec3( 0.030, 0.036, 0.062 ), vec3( 0.006, 0.010, 0.026 ), smoothstep( 0.0, 0.5, direction.y ) ), 1.0 );\n' +
        // Down at the horizon it is as hazy as the ground, or there would be an edge between them.
        'gl_FragColor.rgb = mix( gl_FragColor.rgb, haze, pow( 1.0 - max( direction.y, 0.0 ), 12.0 ) );',
    );
    sky.material.fragmentShader = `uniform float day;\nuniform vec3 haze;\n${sky.material.fragmentShader}`;
    sky.material.uniforms.day = DAY;
    sky.material.uniforms.haze = { value: haze };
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
    return sky;
  }

  /** Adapts to the size of the city. */
  resize(extent: number): void {
    this.fog.density = 0.3 / extent;
    this.land.scale.setScalar(extent * 12);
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
      .copy(this.from)
      .multiplyScalar(half * 3)
      .add(this.sun.target.position);
    return true;
  }
}
