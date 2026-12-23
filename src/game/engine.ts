import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CozyAudio } from './audio';
import {
  DayPalette,
  createSkyMaterial,
  createWorldUniforms,
  sampleDayPalette,
} from './materials';
import {
  AnimatedNpc,
  CourierRig,
  WorldHandles,
  buildCourierRig,
  placeOnSphere,
} from './models';
import {
  BONUS_STAMPS,
  CircleCollider,
  DELIVERY_STOPS,
  LANDMARKS,
  LandmarkDef,
  PLANET_RADIUS,
  SPAWN_DIR,
  SPAWN_FACING,
  Vec3,
  add,
  bearingToTarget,
  buildTangentBasis,
  cross,
  getLandmarkColliders,
  lengthSq,
  normalize,
  pathWeightAt,
  projectOntoTangent,
  resolveSphereCollisions,
  rotateAroundAxis,
  scale,
  stepOnSphere,
  surfaceDistance,
  surfacePoint,
} from './planet';
import {
  COURIER_OUTFITS,
  GameMode,
  GameState,
  TimeMood,
  collectStamp,
  createInitialGameState,
  cycleOutfitIndex,
  deliverParcel,
  getDayProgress,
  getNextPendingStop,
  isDelivered,
} from './state';
import { buildPlanetWorld } from './models';

export interface HudSnapshot {
  state: GameState;
  nearbyStop: LandmarkDef | null;
  targetStop: LandmarkDef | null;
  targetDistanceM: number;
  targetBearingRad: number;
  backend: 'webgpu' | 'webgl';
  courierDistanceTraveled: number;
}

interface Particle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  scale: number;
  color: THREE.Color;
}

const PARTICLE_COUNT = 56;
const GRAVITY = 22.0;
const WALK_SPEED = 6.8;
const SPRINT_SPEED = 10.6;
const JUMP_SPEED = 8.4;

function detectSoftwareGl(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class PlanetGameEngine {
  private readonly container: HTMLElement;
  private readonly onHudUpdate: (snapshot: HudSnapshot) => void;
  private readonly audio = new CozyAudio();
  private readonly isSoftwareGl: boolean;

  private renderer: THREE.WebGPURenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private world: WorldHandles | null = null;
  private courier: CourierRig | null = null;
  private uniforms = createWorldUniforms();
  private keyLight: THREE.DirectionalLight | null = null;
  private hemiLight: THREE.HemisphereLight | null = null;
  private rimLight: THREE.DirectionalLight | null = null;
  private guideArrow: THREE.Group | null = null;

  private particles: Particle[] = [];
  private particleMesh: THREE.InstancedMesh | null = null;
  private particleCursor = 0;

  private gameState: GameState;
  private readonly colliders: CircleCollider[] = getLandmarkColliders();

  // Courier kinematics on the curved sphere
  private posDir: Vec3 = { ...SPAWN_DIR };
  private facing: Vec3 = { ...SPAWN_FACING };
  private altitude = 0;
  private velY = 0;
  private grounded = true;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private walkCycle = 0;
  private stepAccum = 0;
  private distanceTraveled = 0;
  private squashY = 1;
  private squashVel = 0;
  private waveTimer = 0;

  // Camera rig state
  private cameraYaw = 0;
  private currentDayT = 0;
  private titleAngle = 0.25;
  private camPos = new THREE.Vector3(0, 42, 34);
  private camLook = new THREE.Vector3(0, 12, 0);
  private camUp = new THREE.Vector3(0, 1, 0);
  private camShakeTrauma = 0;

  // Input state
  private keys = new Set<string>();
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchSprint = false;
  private dragging = false;
  private lastPointerX = 0;
  private pointerDownX = 0;
  private pointerDownY = 0;

  // Loop & lifecycle
  private disposed = false;
  private frameId = 0;
  private lastTime = 0;
  private hudEmitAccum = 0;
  private backend: 'webgpu' | 'webgl' = 'webgl';
  private resizeObserver: ResizeObserver | null = null;

  // Pre-allocated scratch objects (zero GC in loop)
  private readonly _dummy = new THREE.Object3D();
  private readonly _tmpColor = new THREE.Color();
  private readonly _palette: DayPalette = {
    zenith: new THREE.Color(),
    horizon: new THREE.Color(),
    bottom: new THREE.Color(),
    cloudColor: new THREE.Color(),
    sunDir: new THREE.Vector3(),
    sunColor: new THREE.Color(),
    keyColor: new THREE.Color(),
    keyIntensity: 2.35,
    hemiSky: new THREE.Color(),
    hemiGround: new THREE.Color(),
    hemiIntensity: 1.05,
    waterShallow: new THREE.Color(),
    waterDeep: new THREE.Color(),
    windowGlow: 0.25,
    warmTint: new THREE.Color(),
    fogColor: new THREE.Color(),
  };
  private readonly _desiredCamPos = new THREE.Vector3();
  private readonly _desiredLook = new THREE.Vector3();
  private readonly _desiredUp = new THREE.Vector3();
  private readonly _upVec = new THREE.Vector3();
  private readonly _fwdVec = new THREE.Vector3();
  private readonly _rightVec = new THREE.Vector3();
  private readonly _basisMat = new THREE.Matrix4();
  private readonly _worldPos = new THREE.Vector3();

  constructor(container: HTMLElement, autostart: boolean, onHudUpdate: (snap: HudSnapshot) => void) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.isSoftwareGl = detectSoftwareGl();
    this.gameState = createInitialGameState(autostart);
    this.syncBodyAttributes();
  }

  public async init(): Promise<void> {
    if (this.disposed) return;

    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#95dfd1');
    scene.fog = new THREE.FogExp2('#95dfd1', 0.0022);
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.2, 300);
    camera.position.copy(this.camPos);
    camera.lookAt(0, 8, 0);
    this.camera = camera;

    const renderer = new THREE.WebGPURenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !this.isSoftwareGl;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.tabIndex = 0;

    this.container.innerHTML = '';
    this.container.appendChild(renderer.domElement);
    this.renderer = renderer;

    await renderer.init();
    if (this.disposed) {
      renderer.dispose();
      return;
    }

    const backendObj = renderer.backend as { isWebGPUBackend?: boolean };
    this.backend = backendObj?.isWebGPUBackend ? 'webgpu' : 'webgl';
    document.body.dataset.backend = this.backend;

    // Gentle environment map for window highlights without washing out cel shading
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environmentIntensity = 0.25;
      pmrem.dispose();
    } catch {
      // Safe continue if backend lacks PMREM pass
    }

    // Mint-teal graphic cel Sky Dome
    const skyGeo = new THREE.SphereGeometry(140, 28, 20);
    const skyMat = createSkyMaterial(this.uniforms);
    scene.add(new THREE.Mesh(skyGeo, skyMat));

    // Crisp cel-friendly lighting rig
    this.hemiLight = new THREE.HemisphereLight('#9be5d9', '#5a6e70', 1.05);
    scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight('#fcf8ee', 2.35);
    this.keyLight.position.set(28, 42, 32);
    if (!this.isSoftwareGl) {
      this.keyLight.castShadow = true;
      this.keyLight.shadow.mapSize.set(1024, 1024);
      this.keyLight.shadow.camera.near = 5;
      this.keyLight.shadow.camera.far = 110;
      const d = 32;
      this.keyLight.shadow.camera.left = -d;
      this.keyLight.shadow.camera.right = d;
      this.keyLight.shadow.camera.top = d;
      this.keyLight.shadow.camera.bottom = -d;
      this.keyLight.shadow.bias = -0.0005;
      this.keyLight.shadow.normalBias = 0.03;
    }
    scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight('#b7f0e6', 0.35);
    this.rimLight.position.set(-28, 14, -30);
    scene.add(this.rimLight);

    // Build Planet World
    this.world = buildPlanetWorld(scene, this.uniforms);

    // Build Player Courier Rig
    this.courier = buildCourierRig(this.world.shadowTex);
    placeOnSphere(this.courier.root, this.posDir, this.facing, 0);
    this.world.planetGroup.add(this.courier.root);

    // Build subtle floating compass arrow hovering slightly around courier
    this.guideArrow = this.buildGuideArrow();
    scene.add(this.guideArrow);

    // Build pooled particle ring buffer
    this.initParticles(scene);

    // Attach listeners
    this.bindEvents();
    this.applyDayMood(0, 1);

    // Snap initial camera cleanly
    if (this.gameState.mode === 'playing') {
      this.snapCameraToGameplay();
    } else {
      this.updateTitleCamera(0);
    }

    this.emitHud();
    this.renderer.render(scene, camera);
    this.lastTime = performance.now();
    this.scheduleNextFrame();
  }

  private buildGuideArrow(): THREE.Group {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardNodeMaterial({
      color: '#e09f3e',
      emissive: new THREE.Color('#e09f3e'),
      emissiveIntensity: 0.45,
      roughness: 0.35,
      metalness: 0.2,
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.62, 4), mat);
    cone.rotation.x = Math.PI / 2;
    g.add(cone);
    return g;
  }

  private initParticles(scene: THREE.Scene): void {
    const geo = new THREE.SphereGeometry(0.14, 6, 5);
    const mat = new THREE.MeshBasicNodeMaterial({ color: '#ffffff' });
    const mesh = new THREE.InstancedMesh(geo, mat, PARTICLE_COUNT);
    mesh.frustumCulled = false;
    this.particleMesh = mesh;
    this.particles = [];
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      this.particles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        scale: 0,
        color: new THREE.Color('#ffffff'),
      });
      this._dummy.scale.setScalar(0);
      this._dummy.updateMatrix();
      mesh.setMatrixAt(i, this._dummy.matrix);
      mesh.setColorAt(i, this._tmpColor.set('#ffffff'));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    scene.add(mesh);
  }

  private spawnBurst(dir: Vec3, altitude: number, count: number, colors: string[], speed = 4.2, size = 1.0): void {
    const origin = surfacePoint(dir, altitude);
    const basis = buildTangentBasis(dir);
    for (let i = 0; i < count; i++) {
      const p = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % PARTICLE_COUNT;
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = speed * (0.55 + Math.random() * 0.65);
      const lift = speed * (0.55 + Math.random() * 0.6);

      p.active = true;
      p.life = 0;
      p.maxLife = 0.45 + Math.random() * 0.4;
      p.scale = (0.75 + Math.random() * 0.55) * size;
      p.pos.set(origin.x, origin.y, origin.z);
      p.vel.set(
        basis.east.x * Math.cos(angle) * spd + basis.north.x * Math.sin(angle) * spd + basis.up.x * lift,
        basis.east.y * Math.cos(angle) * spd + basis.north.y * Math.sin(angle) * spd + basis.up.y * lift,
        basis.east.z * Math.cos(angle) * spd + basis.north.z * Math.sin(angle) * spd + basis.up.z * lift,
      );
      p.color.set(colors[i % colors.length]);
    }
  }

  // ---------- Public UI Commands ----------

  public startGame(): void {
    this.audio.unlock();
    if (this.gameState.mode === 'gameover') {
      this.resetRun('playing');
      return;
    }
    this.gameState = {
      ...this.gameState,
      mode: 'playing',
      activeDialogue: null,
    };
    this.keys.clear();
    this.snapCameraToGameplay();
    this.renderer?.domElement.focus();
    this.syncBodyAttributes();
    this.emitHud();
  }

  public restartGame(): void {
    this.audio.unlock();
    this.resetRun('playing');
  }

  public returnToTitle(): void {
    this.resetRun('title');
  }

  public togglePause(): void {
    if (this.gameState.mode === 'playing') {
      this.gameState = { ...this.gameState, mode: 'paused' };
      this.keys.clear();
      this.resetTouchInput();
      this.syncBodyAttributes();
      this.emitHud();
    } else if (this.gameState.mode === 'paused') {
      this.gameState = { ...this.gameState, mode: 'playing' };
      this.keys.clear();
      this.resetTouchInput();
      this.renderer?.domElement.focus();
      this.syncBodyAttributes();
      this.emitHud();
    }
  }

  public keepExploring(): void {
    this.gameState = {
      ...this.gameState,
      mode: 'playing',
      freeExploreAfterWin: true,
      activeDialogue: null,
    };
    this.keys.clear();
    this.renderer?.domElement.focus();
    this.syncBodyAttributes();
    this.emitHud();
  }

  public dismissDialogue(): void {
    if (!this.gameState.activeDialogue) return;
    const shouldShowVictory =
      this.gameState.victorySeen &&
      !this.gameState.freeExploreAfterWin &&
      this.gameState.mode === 'playing';
    this.gameState = {
      ...this.gameState,
      activeDialogue: null,
      mode: shouldShowVictory ? 'gameover' : this.gameState.mode,
    };
    if (shouldShowVictory) {
      this.audio.playVictory();
    }
    this.syncBodyAttributes();
    this.emitHud();
  }

  public toggleMute(): void {
    this.audio.unlock();
    const muted = !this.gameState.muted;
    this.audio.setMuted(muted);
    this.gameState = { ...this.gameState, muted };
    this.emitHud();
  }

  public setTimeMood(mood: TimeMood): void {
    this.gameState = { ...this.gameState, timeMood: mood };
    this.emitHud();
  }

  public cycleOutfit(): void {
    this.audio.unlock();
    const nextIdx = cycleOutfitIndex(this.gameState.outfitIndex);
    this.gameState = { ...this.gameState, outfitIndex: nextIdx };
    this.courier?.setOutfit(COURIER_OUTFITS[nextIdx]);
    this.squashVel += 3.5;
    this.audio.playStamp();
    this.emitHud();
  }

  public setTouchMove(x: number, y: number): void {
    const mag = Math.hypot(x, y);
    if (mag > 1) {
      this.touchMoveX = x / mag;
      this.touchMoveY = y / mag;
      this.touchSprint = true;
    } else {
      this.touchMoveX = x;
      this.touchMoveY = y;
      this.touchSprint = mag > 0.86;
    }
  }

  public triggerJump(): void {
    if (this.gameState.mode !== 'playing') return;
    this.audio.unlock();
    if (this.gameState.activeDialogue) {
      this.dismissDialogue();
      return;
    }
    this.jumpBufferTimer = 0.14;
  }

  public releaseJump(): void {
    if (this.velY > 0) {
      this.velY *= 0.55;
    }
  }

  private resetTouchInput(): void {
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchSprint = false;
  }

  public triggerWave(): void {
    if (this.gameState.mode !== 'playing') return;
    this.audio.unlock();
    this.audio.playWave();
    this.waveTimer = 1.65;
    if (this.courier) this.courier.waveSprite.visible = true;
    this.gameState = { ...this.gameState, wavesShared: this.gameState.wavesShared + 1 };
    this.squashVel += 3.2;

    // Friendly nearby NPCs wave back!
    if (this.world) {
      this.world.npcs.forEach((npc) => {
        if (surfaceDistance(this.posDir, npc.def.npcDir) < 11.5) {
          npc.waveTimer = 2.1;
          npc.waveSprite.visible = true;
          npc.bounceVelocity = 4.6;
        }
      });
    }
    this.emitHud();
  }

  public triggerInteract(): void {
    if (this.gameState.mode !== 'playing') return;
    if (this.gameState.activeDialogue) {
      this.dismissDialogue();
      return;
    }
    const nearby = this.findNearbyStop();
    if (!nearby) return;

    if (nearby.isHub) {
      this.audio.unlock();
      this.audio.playWave();
      this.gameState = {
        ...this.gameState,
        activeDialogue: {
          npcName: nearby.npcName,
          npcRole: nearby.npcRole,
          landmarkName: nearby.name,
          parcelTitle: nearby.parcelTitle,
          emoji: nearby.greetingEmoji,
          lines: nearby.dialogue,
        },
      };
      this.emitHud();
      return;
    }

    if (isDelivered(this.gameState, nearby.id)) {
      this.triggerWave();
      return;
    }

    this.audio.unlock();
    const res = deliverParcel(this.gameState, nearby.id);
    if (!res.deliveredNow) return;

    this.gameState = res.state;
    this.audio.playDelivery();
    this.camShakeTrauma = Math.min(1, this.camShakeTrauma + 0.28);
    this.spawnBurst(
      nearby.npcDir,
      1.3,
      20,
      [nearby.parcelColor, nearby.accentColor, '#fdf5e4', '#f4c95d'],
      5.2,
      1.15,
    );

    const npc = this.world?.npcs.get(nearby.id);
    if (npc) {
      npc.markerGroup.visible = false;
      npc.waveTimer = 2.4;
      npc.waveSprite.visible = true;
      npc.bounceVelocity = 6.2;
    }
    this.syncBodyAttributes();
    this.emitHud();
  }

  private resetRun(nextMode: GameMode): void {
    this.gameState = createInitialGameState(nextMode === 'playing');
    this.gameState.muted = this.audio.isMuted();
    this.posDir = { ...SPAWN_DIR };
    this.facing = { ...SPAWN_FACING };
    this.altitude = 0;
    this.velY = 0;
    this.grounded = true;
    this.cameraYaw = 0;
    this.distanceTraveled = 0;
    this.walkCycle = 0;
    this.waveTimer = 0;
    this.keys.clear();
    this.resetTouchInput();

    if (this.courier) {
      placeOnSphere(this.courier.root, this.posDir, this.facing, 0);
      this.courier.waveSprite.visible = false;
    }
    if (this.world) {
      this.world.npcs.forEach((npc) => {
        npc.markerGroup.visible = !npc.def.isHub;
        npc.waveSprite.visible = false;
        npc.waveTimer = 0;
      });
      this.world.stamps.forEach((st) => {
        st.collected = false;
        st.group.visible = true;
      });
    }
    if (nextMode === 'playing') {
      this.snapCameraToGameplay();
      this.renderer?.domElement.focus();
    }
    this.syncBodyAttributes();
    this.emitHud();
  }

  private syncBodyAttributes(): void {
    document.body.dataset.state = this.gameState.mode;
    document.body.dataset.delivered = String(this.gameState.deliveredIds.length);
    document.body.dataset.distance = String(Math.round(this.distanceTraveled));
  }

  // ---------- Events ----------

  private handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code) &&
      (this.gameState.mode === 'playing' || this.gameState.mode === 'title')
    ) {
      e.preventDefault();
    }

    if (this.gameState.mode === 'title') {
      if (code === 'Enter' || code === 'Space') {
        this.startGame();
      }
      return;
    }

    if (code === 'KeyM' && !e.repeat) {
      this.toggleMute();
      return;
    }

    if ((code === 'Escape' || code === 'KeyP') && !e.repeat) {
      if (this.gameState.activeDialogue) {
        this.dismissDialogue();
      } else {
        this.togglePause();
      }
      return;
    }

    if (this.gameState.mode !== 'playing') return;

    if (code === 'Space' && !e.repeat) {
      if (this.gameState.activeDialogue) {
        this.dismissDialogue();
        return;
      }
      this.jumpBufferTimer = 0.14;
    }
    if ((code === 'KeyE' || code === 'Enter') && !e.repeat) {
      this.triggerInteract();
      return;
    }
    if ((code === 'KeyQ' || code === 'Tab') && !e.repeat) {
      e.preventDefault();
      this.triggerWave();
      return;
    }

    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    if (e.code === 'Space' && this.velY > 0) {
      this.velY *= 0.5;
    }
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.resetTouchInput();
    this.dragging = false;
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.audio.unlock();
    this.dragging = true;
    this.lastPointerX = e.clientX;
    this.pointerDownX = e.clientX;
    this.pointerDownY = e.clientY;
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.dragging || this.gameState.mode !== 'playing') return;
    const dx = e.clientX - this.lastPointerX;
    this.lastPointerX = e.clientX;
    this.cameraYaw -= dx * 0.0065;
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (!this.dragging) return;
    this.dragging = false;
    const moved = Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY);
    if (moved < 6 && this.gameState.mode === 'playing') {
      // Friendly click-to-interact when near a villager
      if (this.gameState.activeDialogue) {
        this.dismissDialogue();
      } else if (this.findNearbyStop()) {
        this.triggerInteract();
      }
    }
  };

  private handleResize = (): void => {
    if (!this.renderer || !this.camera) return;
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('visibilitychange', this.handleBlur);
    const el = this.renderer?.domElement;
    if (el) {
      el.addEventListener('pointerdown', this.handlePointerDown);
      window.addEventListener('pointermove', this.handlePointerMove);
      window.addEventListener('pointerup', this.handlePointerUp);
    }
    this.resizeObserver = new ResizeObserver(this.handleResize);
    this.resizeObserver.observe(this.container);
  }

  private unbindEvents(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('visibilitychange', this.handleBlur);
    const el = this.renderer?.domElement;
    if (el) {
      el.removeEventListener('pointerdown', this.handlePointerDown);
    }
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  // ---------- Frame Loop ----------

  private getWebGL2Context(): WebGL2RenderingContext | null {
    if (!this.renderer) return null;
    try {
      const backend = this.renderer.backend as { gl?: WebGL2RenderingContext };
      if (backend?.gl && typeof backend.gl.fenceSync === 'function') {
        return backend.gl;
      }
      const ctx = this.renderer.domElement.getContext('webgl2');
      if (ctx && typeof ctx.fenceSync === 'function') return ctx;
    } catch {
      return null;
    }
    return null;
  }

  private afterDraw(cb: () => void): void {
    const gl = this.getWebGL2Context();
    if (!gl) {
      this.frameId = window.setTimeout(cb, 120);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 12);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 110);
      }
    };
    this.frameId = window.setTimeout(poll, 12);
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => {
        if (!this.disposed) this.tick();
      });
    } else {
      this.frameId = window.requestAnimationFrame(() => this.tick());
    }
  }

  private tick(): void {
    if (this.disposed || !this.renderer || !this.scene || !this.camera) return;

    const now = performance.now();
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    const timeSec = now * 0.001;

    // Day-to-sunset lighting transition
    const targetDayT = getDayProgress(this.gameState);
    this.currentDayT = THREE.MathUtils.damp(this.currentDayT, targetDayT, 2.2, dt);
    this.applyDayMood(this.currentDayT, dt);

    // Ambient planet motion runs in title & playing for living beauty
    if (this.gameState.mode !== 'paused') {
      this.updateWorldAnimations(dt, timeSec);
    }

    if (this.gameState.mode === 'title') {
      this.titleAngle += dt * 0.14;
      this.updateTitleCamera(dt);
    } else if (this.gameState.mode === 'playing') {
      this.gameState.elapsedSeconds += dt;
      this.updateCourier(dt, timeSec);
      this.updateStamps(dt, timeSec);
      this.updateGuideArrow(timeSec);
      this.updateGameplayCamera(dt);
    } else {
      // Gently breathe camera while paused/gameover
      this.updateGameplayCamera(dt * 0.25);
    }

    this.updateParticles(dt);
    this.renderer.render(this.scene, this.camera);

    // Throttled HUD update
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.14) {
      this.hudEmitAccum = 0;
      this.syncBodyAttributes();
      this.emitHud();
    }

    this.scheduleNextFrame();
  }

  private applyDayMood(t: number, _dt: number): void {
    sampleDayPalette(t, this._palette);
    this.uniforms.zenithColor.value.copy(this._palette.zenith);
    this.uniforms.horizonColor.value.copy(this._palette.horizon);
    this.uniforms.bottomColor.value.copy(this._palette.bottom);
    this.uniforms.cloudColor.value.copy(this._palette.cloudColor);
    this.uniforms.sunDir.value.copy(this._palette.sunDir);
    this.uniforms.sunColor.value.copy(this._palette.sunColor);
    this.uniforms.waterShallow.value.copy(this._palette.waterShallow);
    this.uniforms.waterDeep.value.copy(this._palette.waterDeep);
    this.uniforms.windowGlow.value = this._palette.windowGlow;
    this.uniforms.warmTint.value.copy(this._palette.warmTint);

    if (this.scene) {
      if (this.scene.background instanceof THREE.Color) {
        this.scene.background.copy(this._palette.fogColor);
      }
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.copy(this._palette.fogColor);
      }
    }
    if (this.keyLight) {
      this.keyLight.color.copy(this._palette.keyColor);
      this.keyLight.intensity = this._palette.keyIntensity;
      this.keyLight.position.copy(this._palette.sunDir).multiplyScalar(58);
    }
    if (this.hemiLight) {
      this.hemiLight.color.copy(this._palette.hemiSky);
      this.hemiLight.groundColor.copy(this._palette.hemiGround);
      this.hemiLight.intensity = this._palette.hemiIntensity;
    }
  }

  private updateWorldAnimations(dt: number, timeSec: number): void {
    if (!this.world) return;

    if (this.world.windmillBlades) {
      this.world.windmillBlades.rotation.z -= dt * 0.55;
    }
    if (this.world.lighthouseBeam) {
      this.world.lighthouseBeam.rotation.y += dt * 0.48;
    }
    if (this.world.sailboat) {
      const bob = Math.sin(timeSec * 1.4) * 0.14;
      this.world.sailboat.position
        .copy(this.world.boatBasePos)
        .addScaledVector(this.world.boatUp, bob);
    }
    for (const puff of this.world.smokePuffs) {
      puff.age += dt;
      if (puff.age > 4.2) puff.age = 0;
      const k = puff.age / 4.2;
      puff.mesh.position.copy(puff.origin).addScaledVector(puff.up, k * 3.8);
      puff.mesh.position.x += Math.sin(timeSec * 0.9 + k * 4) * k * 0.9;
      puff.mesh.scale.setScalar(0.6 + k * 1.9);
      const m = puff.mesh.material as THREE.MeshToonNodeMaterial;
      m.opacity = (1 - k) * 0.62;
    }
    for (const c of this.world.clouds) {
      c.group.position.applyAxisAngle(c.axis, c.speed * dt);
      const len = c.group.position.length();
      const targetLen = c.baseRadius + Math.sin(timeSec * 0.5 + c.bobPhase) * 0.45;
      c.group.position.multiplyScalar(targetLen / Math.max(0.1, len));
      c.group.lookAt(0, 0, 0);
      c.group.rotateX(Math.PI / 2);
    }

    // Idle villagers bounce & wave gently
    this.world.npcs.forEach((npc: AnimatedNpc) => {
      npc.bodyGroup.position.y = Math.sin(timeSec * 2.2 + npc.basePhase) * 0.045 + npc.bounceY;
      if (npc.bounceY > 0 || npc.bounceVelocity !== 0) {
        npc.bounceVelocity -= 24 * dt;
        npc.bounceY += npc.bounceVelocity * dt;
        if (npc.bounceY <= 0) {
          npc.bounceY = 0;
          npc.bounceVelocity = 0;
        }
      }

      if (npc.markerGroup.visible) {
        npc.markerGroup.position.y = 2.65 + Math.sin(timeSec * 3.1 + npc.basePhase) * 0.16;
        npc.markerGroup.rotation.y = timeSec * 1.35 + npc.basePhase;
      }

      if (npc.waveTimer > 0) {
        npc.waveTimer -= dt;
        npc.rightArm.rotation.z = -2.4 + Math.sin(timeSec * 11) * 0.35;
        if (npc.waveTimer <= 0) {
          npc.waveSprite.visible = false;
        }
      } else {
        npc.rightArm.rotation.z = THREE.MathUtils.damp(npc.rightArm.rotation.z, -0.1, 8, dt);
      }
      npc.leftArm.rotation.x = Math.sin(timeSec * 1.6 + npc.basePhase) * 0.1;
    });
  }

  private updateCourier(dt: number, timeSec: number): void {
    if (!this.courier) return;

    // Keyboard camera yaw rotation (optional convenience)
    if (this.keys.has('KeyJ')) this.cameraYaw += dt * 1.9;
    if (this.keys.has('KeyL')) this.cameraYaw -= dt * 1.9;

    let moveX = 0;
    let moveZ = 0;
    if (!this.gameState.activeDialogue) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveZ += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveZ -= 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
      moveX += this.touchMoveX;
      moveZ += this.touchMoveY;
    }

    const inputMag = Math.hypot(moveX, moveZ);
    const deadzone = 0.08;
    const moving = inputMag > deadzone;
    const sprinting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchSprint;
    const speed = sprinting ? SPRINT_SPEED : WALK_SPEED;

    // Compute camera-relative movement tangent on the sphere
    const basis = buildTangentBasis(this.posDir, this.facing);
    let camFwd = basis.north;
    if (this.camera) {
      const lookDir = {
        x: this.camLook.x - this.camPos.x,
        y: this.camLook.y - this.camPos.y,
        z: this.camLook.z - this.camPos.z,
      };
      const proj = projectOntoTangent(lookDir, this.posDir);
      if (lengthSq(proj) > 1e-4) camFwd = normalize(proj);
    }
    const camRight = normalize(cross(camFwd, basis.up));

    let moveDelta: Vec3 = { x: 0, y: 0, z: 0 };

    if (moving) {
      const analogScale = Math.min(1, inputMag);
      const inputVec = normalize(add(scale(camFwd, moveZ), scale(camRight, moveX)));
      const stepDist = speed * analogScale * dt;
      moveDelta = scale(inputVec, stepDist);
      const next = stepOnSphere(this.posDir, this.facing, moveDelta);
      this.posDir = resolveSphereCollisions(next.dir, this.colliders);

      // Smoothly turn courier facing toward travel direction
      const turnT = 1 - Math.exp(-12 * dt);
      const blended = add(scale(next.facing, 1 - turnT), scale(inputVec, turnT));
      const pBlended = projectOntoTangent(blended, this.posDir);
      if (lengthSq(pBlended) > 1e-6) {
        this.facing = normalize(pBlended);
      }

      this.distanceTraveled += stepDist;
      this.walkCycle += stepDist * (sprinting ? 2.15 : 1.75);
      this.stepAccum += stepDist;

      if (this.grounded && this.stepAccum > 2.2) {
        this.stepAccum = 0;
        const onStone = pathWeightAt(this.posDir) > 0.35;
        this.audio.playFootstep(onStone);
        if (sprinting) {
          this.spawnBurst(this.posDir, 0.15, 3, ['#ede0c8', '#d7cbb3'], 1.8, 0.7);
        }
      }
    }

    // Coyote time & jump buffering
    if (this.grounded) {
      this.coyoteTimer = 0.1;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }
    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    }

    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      this.jumpBufferTimer = 0;
      this.coyoteTimer = 0;
      this.grounded = false;
      this.velY = JUMP_SPEED;
      this.squashY = 1.24;
      this.squashVel = 0;
      this.audio.playHop();
      this.spawnBurst(this.posDir, 0.12, 5, ['#f5ead4', '#d8cab1'], 2.4, 0.8);
    }

    if (!this.grounded) {
      this.velY -= GRAVITY * dt;
      this.altitude += this.velY * dt;
      if (this.altitude <= 0) {
        this.altitude = 0;
        this.velY = 0;
        this.grounded = true;
        this.squashY = 0.74;
        this.squashVel = 0;
        this.audio.playLand();
        this.spawnBurst(this.posDir, 0.1, 6, ['#ede0c8', '#b8ab96'], 2.6, 0.75);
      }
    }

    // Spring-damper squash & stretch back to 1.0
    const springF = (1 - this.squashY) * 140 - this.squashVel * 14;
    this.squashVel += springF * dt;
    this.squashY = THREE.MathUtils.clamp(this.squashY + this.squashVel * dt, 0.65, 1.35);
    const invXZ = 1 / Math.sqrt(this.squashY);
    this.courier.visual.scale.set(invXZ, this.squashY, invXZ);

    // Distance-synced gait & scarf flutter
    const gaitSwing = moving && this.grounded ? Math.sin(this.walkCycle) : 0;
    const armSwing = moving ? gaitSwing * 0.78 : Math.sin(timeSec * 1.8) * 0.06;
    this.courier.leftLeg.rotation.x = THREE.MathUtils.damp(this.courier.leftLeg.rotation.x, gaitSwing * 0.72, 14, dt);
    this.courier.rightLeg.rotation.x = THREE.MathUtils.damp(this.courier.rightLeg.rotation.x, -gaitSwing * 0.72, 14, dt);
    this.courier.leftArm.rotation.x = THREE.MathUtils.damp(this.courier.leftArm.rotation.x, -armSwing, 14, dt);

    if (this.waveTimer > 0) {
      this.waveTimer -= dt;
      this.courier.rightArm.rotation.z = -2.35 + Math.sin(timeSec * 13) * 0.32;
      if (this.waveTimer <= 0) {
        this.courier.waveSprite.visible = false;
      }
    } else {
      this.courier.rightArm.rotation.z = THREE.MathUtils.damp(this.courier.rightArm.rotation.z, -0.08, 12, dt);
      this.courier.rightArm.rotation.x = THREE.MathUtils.damp(this.courier.rightArm.rotation.x, armSwing, 14, dt);
    }

    const bob = moving && this.grounded ? Math.abs(Math.sin(this.walkCycle)) * 0.14 : Math.sin(timeSec * 2.4) * 0.03;
    this.courier.body.position.y = bob;
    this.courier.scarfTail.rotation.x = moving ? 0.35 + Math.sin(timeSec * 11) * 0.25 : 0.08 + Math.sin(timeSec * 3.1) * 0.1;

    // Ground shadow shrinks smoothly with jump height
    const sFactor = THREE.MathUtils.clamp(1 - this.altitude * 0.14, 0.45, 1);
    this.courier.shadowDisc.scale.setScalar(sFactor);
    this.courier.shadowDisc.position.y = 0.035 - this.altitude;

    placeOnSphere(this.courier.root, this.posDir, this.facing, this.altitude);
  }

  private updateStamps(_dt: number, timeSec: number): void {
    if (!this.world) return;
    for (const s of this.world.stamps) {
      if (s.collected) continue;
      s.group.rotation.y += 0.025;
      const alt = 1.05 + Math.sin(timeSec * 2.8 + s.phase) * 0.24;
      const p = surfacePoint(s.dir, alt);
      s.group.position.set(p.x, p.y, p.z);

      if (surfaceDistance(this.posDir, s.dir) < 1.85) {
        const res = collectStamp(this.gameState, s.id);
        if (res.collectedNow) {
          this.gameState = res.state;
          s.collected = true;
          s.group.visible = false;
          this.audio.playStamp();
          this.spawnBurst(s.dir, 1.0, 14, ['#f4c95d', '#fdf5e4', '#e67c5c'], 4.2, 0.9);
          this.emitHud();
        }
      }
    }
  }

  private updateGuideArrow(timeSec: number): void {
    if (!this.guideArrow) return;
    const target = this.getActiveTargetStop();
    if (!target || this.gameState.mode !== 'playing') {
      this.guideArrow.visible = false;
      return;
    }
    const dist = surfaceDistance(this.posDir, target.npcDir);
    if (dist < 6.0) {
      this.guideArrow.visible = false;
      return;
    }
    this.guideArrow.visible = true;

    const up = this.posDir;
    const toTarget = projectOntoTangent(
      { x: target.npcDir.x - up.x, y: target.npcDir.y - up.y, z: target.npcDir.z - up.z },
      up,
    );
    const arrowDir = lengthSq(toTarget) > 1e-6 ? normalize(toTarget) : this.facing;
    const hovered = stepOnSphere(this.posDir, arrowDir, scale(arrowDir, 2.2)).dir;
    const alt = 0.68 + Math.sin(timeSec * 4.0) * 0.1;
    placeOnSphere(this.guideArrow, hovered, arrowDir, alt);
  }

  private updateParticles(dt: number): void {
    if (!this.particleMesh) return;
    let dirty = false;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      dirty = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this._dummy.scale.setScalar(0);
        this._dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, this._dummy.matrix);
        continue;
      }
      // Pull lightly toward planet center
      const len = p.pos.length() || 1;
      p.vel.x -= (p.pos.x / len) * 9.5 * dt;
      p.vel.y -= (p.pos.y / len) * 9.5 * dt;
      p.vel.z -= (p.pos.z / len) * 9.5 * dt;
      p.pos.addScaledVector(p.vel, dt);

      const k = 1 - p.life / p.maxLife;
      this._dummy.position.copy(p.pos);
      this._dummy.scale.setScalar(p.scale * k);
      this._dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this._dummy.matrix);
      this.particleMesh.setColorAt(i, p.color);
    }
    if (dirty) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  private updateTitleCamera(dt: number): void {
    if (!this.camera) return;
    // Heroic low-angle street vista framing the courier, slate road, overpass, workshop & cyan boat
    const upVec = this._upVec.set(this.posDir.x, this.posDir.y, this.posDir.z).normalize();
    const basis = buildTangentBasis(this.posDir, this.facing);
    const fwdVec = this._fwdVec.set(basis.north.x, basis.north.y, basis.north.z).normalize();
    const rightVec = this._rightVec.crossVectors(fwdVec, upVec).normalize();
    const sway = Math.sin(this.titleAngle * 0.65) * 0.35;

    const p = surfacePoint(this.posDir, 1.15);
    this._worldPos.set(p.x, p.y, p.z);

    this._desiredCamPos
      .copy(this._worldPos)
      .addScaledVector(fwdVec, -8.3)
      .addScaledVector(upVec, 2.65)
      .addScaledVector(rightVec, -0.25 + sway);
    this._desiredLook
      .copy(this._worldPos)
      .addScaledVector(fwdVec, 7.6)
      .addScaledVector(upVec, 1.55)
      .addScaledVector(rightVec, 0.2);
    this._desiredUp.copy(upVec);

    const k = dt > 0 ? 1 - Math.exp(-3.2 * dt) : 1;
    this.camPos.lerp(this._desiredCamPos, k);
    this.camLook.lerp(this._desiredLook, k);
    this.camUp.lerp(this._desiredUp, k).normalize();

    this.camera.position.copy(this.camPos);
    this.camera.up.copy(this.camUp);
    this.camera.lookAt(this.camLook);
  }

  private snapCameraToGameplay(): void {
    this.computeGameplayCameraTargets();
    this.camPos.copy(this._desiredCamPos);
    this.camLook.copy(this._desiredLook);
    this.camUp.copy(this._desiredUp);
    if (this.camera) {
      this.camera.position.copy(this.camPos);
      this.camera.up.copy(this.camUp);
      this.camera.lookAt(this.camLook);
    }
  }

  private computeGameplayCameraTargets(): void {
    const upVec = this._upVec.set(this.posDir.x, this.posDir.y, this.posDir.z).normalize();
    const basis = buildTangentBasis(this.posDir, this.facing);
    const fwdRaw = rotateAroundAxis(basis.north, this.posDir, this.cameraYaw);
    const fwdVec = this._fwdVec.set(fwdRaw.x, fwdRaw.y, fwdRaw.z).normalize();

    const p = surfacePoint(this.posDir, this.altitude + 1.15);
    this._worldPos.set(p.x, p.y, p.z);

    // Low-angle curved-street third-person framing showing full courier on slate road under overpass
    this._desiredCamPos
      .copy(this._worldPos)
      .addScaledVector(fwdVec, -8.8)
      .addScaledVector(upVec, 2.85);
    this._desiredLook
      .copy(this._worldPos)
      .addScaledVector(fwdVec, 7.6)
      .addScaledVector(upVec, 1.5);
    this._desiredUp.copy(upVec);
  }

  private updateGameplayCamera(dt: number): void {
    if (!this.camera) return;
    this.computeGameplayCameraTargets();

    const kPos = 1 - Math.exp(-5.8 * dt);
    const kLook = 1 - Math.exp(-8.0 * dt);
    this.camPos.lerp(this._desiredCamPos, kPos);
    this.camLook.lerp(this._desiredLook, kLook);
    this.camUp.lerp(this._desiredUp, kPos).normalize();

    this.camera.position.copy(this.camPos);
    if (this.camShakeTrauma > 0) {
      this.camShakeTrauma = Math.max(0, this.camShakeTrauma - dt * 1.8);
      const s = this.camShakeTrauma * this.camShakeTrauma * 0.45;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
    }

    // Keep camera right-handed smoothly aligned to sphere normal
    this._rightVec.crossVectors(this.camUp, this.camLook).normalize();
    if (this._rightVec.lengthSq() > 1e-4) {
      this._basisMat.identity();
    }
    this.camera.up.copy(this.camUp);
    this.camera.lookAt(this.camLook);
  }

  private findNearbyStop(): LandmarkDef | null {
    let best: LandmarkDef | null = null;
    let bestD = 4.6;
    for (const lm of LANDMARKS) {
      const d = surfaceDistance(this.posDir, lm.npcDir);
      if (d < bestD) {
        bestD = d;
        best = lm;
      }
    }
    return best;
  }

  private getActiveTargetStop(): LandmarkDef | null {
    // Prefer closest undelivered stop, or route order
    const pending = DELIVERY_STOPS.filter((s) => !isDelivered(this.gameState, s.id));
    if (pending.length === 0) return null;
    return getNextPendingStop(this.gameState) ?? pending[0];
  }

  private emitHud(): void {
    const nearbyStop = this.findNearbyStop();
    const targetStop = this.getActiveTargetStop();
    const targetDistanceM = targetStop ? surfaceDistance(this.posDir, targetStop.npcDir) : 0;
    const targetBearingRad = targetStop ? bearingToTarget(this.posDir, this.facing, targetStop.npcDir) : 0;

    this.onHudUpdate({
      state: { ...this.gameState },
      nearbyStop,
      targetStop,
      targetDistanceM,
      targetBearingRad,
      backend: this.backend,
      courierDistanceTraveled: this.distanceTraveled,
    });
  }

  public dispose(): void {
    this.disposed = true;
    window.cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.unbindEvents();
    this.audio.dispose();
    this.world?.dispose();
    this.renderer?.dispose();
    this.renderer = null;
  }
}
