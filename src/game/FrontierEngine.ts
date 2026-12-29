import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  WORLD_SIZE,
  WORLD_HALF,
  HEIGHTFIELD_SUBDIVISIONS,
  groundHeightAt,
  isOnRoad,
  isRoadMarking,
  isSidewalk,
  getRegionName,
  isWaterAt,
} from './terrain';
import { createFrontierTextures, type FrontierTextures } from './textures';
import { FrontierAudio } from './audio';
import { ArticulatedRagdoll } from './RagdollSystem';
import type { VoxelBodyPart, VoxelLayer, NpcVoxelSet } from './VoxelGore';
import { Box3DBloodSystem, pickBlueBloodColor } from './Box3DBloodSystem';
import {
  buildHumanoidRig,
  buildHorseRig,
  buildFrontierBuilding,
  buildWaterTower,
  buildWindmill,
  buildSedanRig,
  buildUrbanTree,
  buildSkyscraper,
  buildShippingContainer,
  buildJerseyBarrier,
  buildHitchingPost,
  buildCampfire,
  buildHatGroup,
  buildRevolverGroup,
  type HumanoidRig,
  type HorseRig,
  type SedanRig,
  type BuildingColliderDef,
} from './models';
import { NPC_PROFILES, pickLine, type NpcProfile } from './npcData';
import {
  DEFAULT_PLAYER_APPEARANCE,
  type ActiveWeapon,
  type GameHudState,
  type HitZone,
  type HudNotification,
  type InteractionAction,
  type MinimapBlip,
  type NpcState,
  type PlayerAppearance,
  type SpeechBubbleView,
  type TargetNpcHud,
  type TimeOfDayPreset,
} from './types';

interface DynamicProp {
  mesh: THREE.Object3D;
  body: RAPIER.RigidBody;
  kind: 'hat' | 'gun' | 'debris';
  life?: number;
}

interface PhysicsVehicle {
  id: number;
  kind: 'atv' | 'sedan';
  label: string;
  root: THREE.Group;
  body: RAPIER.RigidBody;
  chassisCollider: RAPIER.Collider;
  controller: RAPIER.DynamicRayCastVehicleController;
  wheelConn: { x: number; y: number; z: number }[];
  wheelRadius: number;
  suspRest: number;
  steerAngle: number;
  mass: number;
  halfW: number;
  halfH: number;
  halfL: number;
  maxSpeed: number;
  boostSpeed: number;
  engineForce: number;
  maxBrake: number;
  wheels: THREE.Object3D[];
  steerPivot?: THREE.Object3D;
  sedanRig?: SedanRig;
  atvRig?: HorseRig;
  damage: number;
  smokeTimer: number;
  crashCooldown: number;
  prevVel: THREE.Vector3;
  hasPrevVel: boolean;
  homePos: THREE.Vector3;
  homeYaw: number;
  speed: number;
  whistleTarget: boolean;
}

interface ParticleItem {
  active: boolean;
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  baseOpacity: number;
  gravity: number;
  grow: number;
}

interface TracerLine {
  line: THREE.Line;
  life: number;
}

interface NpcEntity {
  id: number;
  profile: NpcProfile;
  rig: HumanoidRig;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  ragdoll: ArticulatedRagdoll | null;
  state: NpcState;
  prevState: NpcState;
  health: number;
  maxHealth: number;
  disposition: number;
  armed: boolean;
  hasHat: boolean;
  limping: boolean;
  yaw: number;
  stateTimer: number;
  ragdollTimer: number;
  attackCooldown: number;
  patrolTarget: THREE.Vector3;
  speechText: string;
  speechTimer: number;
  speechTone: 'neutral' | 'friendly' | 'hostile' | 'witness' | 'panic';
  walkCycle: number;
  robbable: boolean;
  witnessReported: boolean;
  homePos: THREE.Vector3;
  lastHitTime: number;
  prevTorsoVel: THREE.Vector3;
  prevHeadVel: THREE.Vector3;
  hasPrevVel: boolean;
  impactAccum: number;
  impactCooldown: number;
  swearCooldown: number;
  attackedPlayer: boolean;
  aggroTimer: number;
}

interface VoxelGoreItem {
  active: boolean;
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
  bounces: number;
  isBlood: boolean;
  size: number;
}

interface GroundSplatterItem {
  active: boolean;
  mesh: THREE.Mesh;
  life: number;
}

// Reusable math scratch objects (zero GC in loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _playerPos = new THREE.Vector3(0, 1, 18);
const _camTarget = new THREE.Vector3();
const _desiredCamPos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

interface ShellCasingItem {
  active: boolean;
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
  bounces: number;
  isMag: boolean;
  isShell: boolean;
}

type FirearmWeapon = 'revolver' | 'deagle' | 'shotgun' | 'repeater';

const APPEARANCE_STORAGE_KEY = 'red_mesa_player_appearance_v1';

function loadPlayerAppearance(): PlayerAppearance {
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PLAYER_APPEARANCE };
    const parsed = JSON.parse(raw) as Partial<PlayerAppearance>;
    return {
      ...DEFAULT_PLAYER_APPEARANCE,
      ...parsed,
      name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.slice(0, 20) : DEFAULT_PLAYER_APPEARANCE.name,
    };
  } catch {
    return { ...DEFAULT_PLAYER_APPEARANCE };
  }
}

const PLAYER_PROFILE: NpcProfile = {
  name: DEFAULT_PLAYER_APPEARANCE.name,
  role: 'drifter',
  coatColor: DEFAULT_PLAYER_APPEARANCE.coatColor,
  shirtColor: DEFAULT_PLAYER_APPEARANCE.shirtColor,
  pantsColor: DEFAULT_PLAYER_APPEARANCE.pantsColor,
  hatColor: DEFAULT_PLAYER_APPEARANCE.hatColor,
  skinColor: DEFAULT_PLAYER_APPEARANCE.skinColor,
  bandanaColor: null,
  hasMustache: DEFAULT_PLAYER_APPEARANCE.hasMustache,
  bravery: 1,
  temper: 0.5,
  armed: true,
};

export class FrontierEngine {
  private container: HTMLElement;
  private onHudUpdate: (state: GameHudState) => void;
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private textures!: FrontierTextures;
  private audio = new FrontierAudio();
  private isSoftwareGl = false;

  private rapierWorld!: RAPIER.World;
  private playerBody!: RAPIER.RigidBody;
  private playerCollider!: RAPIER.Collider;
  private playerRig!: HumanoidRig;
  private vehicles: PhysicsVehicle[] = [];
  private activeVehicle: PhysicsVehicle | null = null;
  private atvVehicle: PhysicsVehicle | null = null;
  private horseRig!: HorseRig;
  private horsePos = new THREE.Vector3(-4.5, 0, 4.2);
  private horseYaw = Math.PI * 0.15;
  private horseSpeed = 0;
  private ridingHorse = false;

  private playerYaw = Math.PI;
  private cameraYaw = Math.PI;
  private cameraPitch = 0.24;
  private playerWalkCycle = 0;
  private footstepAccum = 0;
  private health = 100;
  private maxHealth = 100;
  private stamina = 100;
  private deadEye = 100;
  private deadEyeActive = false;
  private ammo = 15;
  private maxAmmo = 15;
  private weaponAmmo: Record<FirearmWeapon, number> = {
    revolver: 15,
    deagle: 7,
    shotgun: 6,
    repeater: 30,
  };
  private readonly weaponMaxAmmo: Record<FirearmWeapon, number> = {
    revolver: 15,
    deagle: 7,
    shotgun: 6,
    repeater: 30,
  };
  private reloading = false;
  private reloadTimer = 0;
  private reloadDuration = 1.0;
  private reloadMagDropped = false;
  private reloadRackPlayed = false;
  private fireCooldown = 0;
  // Cinema-grade procedural weapon & character animation state
  private recoilKick = 0;
  private recoilVel = 0;
  private recoilPitch = 0;
  private recoilYaw = 0;
  private camRecoilPitch = 0;
  private camRecoilYaw = 0;
  private fovPunch = 0;
  private slideKick = 0;
  private pumpAnimTimer = 0;
  private pumpShellEjected = false;
  private drawProgress = 1;
  private flinchTimer = 0;
  private gunSmokeTimer = 0;
  private aimBlend = 0;
  private smoothMoveSpeed = 0;
  private moveLeanX = 0;
  private moveLeanZ = 0;
  private money = 45;
  private honor = 15;
  private wantedLevel = 0;
  private bounty = 0;
  private wantedCooldown = 0;
  private activeWeapon: ActiveWeapon = 'revolver';
  private isAiming = false;
  private hitMarker = 0;
  private damageFlash = 0;
  private shakeIntensity = 0;
  private playerDead = false;
  private playerRespawnTimer = 0;
  private deathFade = 0;
  private underAttackTimer = 0;
  private deathOrbitAngle = 0;
  private customizeOpen = false;
  private playerAppearance: PlayerAppearance = loadPlayerAppearance();
  private playerRagdoll: ArticulatedRagdoll | null = null;
  private prevPlayerVy = 0;
  private playerWasGrounded = true;
  private prevPlayerTorsoVel = new THREE.Vector3();
  private prevPlayerHeadVel = new THREE.Vector3();
  private hasPlayerPrevVel = false;
  private playerImpactAccum = 0;
  private playerImpactCooldown = 0;

  private npcs: NpcEntity[] = [];
  private hitMeshes: THREE.Object3D[] = [];
  private props: DynamicProp[] = [];
  private particlePool: ParticleItem[] = [];
  private voxelPool: VoxelGoreItem[] = [];
  private splatterPool: GroundSplatterItem[] = [];
  private casingPool: ShellCasingItem[] = [];
  private bloodSystem!: Box3DBloodSystem;
  private tracers: TracerLine[] = [];
  private windmillBlades: THREE.Group | null = null;
  private campfireFlames: THREE.Mesh[] = [];
  private campfireLight: THREE.PointLight | null = null;
  private lanternLights: THREE.PointLight[] = [];

  private lassoTarget: NpcEntity | null = null;
  private lassoLine!: THREE.Line;
  private lassoPositions = new Float32Array(20 * 3);

  private witnessNpc: NpcEntity | null = null;
  private witnessProgress = 0;

  private sunLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private rimLight!: THREE.DirectionalLight;
  private fog!: THREE.FogExp2;
  private timePreset: TimeOfDayPreset = 'sunset';

  private keys: Record<string, boolean> = {};
  private pointerLocked = false;
  private isMouseDragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private raycaster = new THREE.Raycaster();
  private muzzleLight!: THREE.PointLight;
  private muzzleFlashTimer = 0;
  private particleGeo!: THREE.DodecahedronGeometry;
  private voxelGeo!: THREE.BoxGeometry;
  private splatterGeo!: THREE.BoxGeometry;
  private splatterMat!: THREE.MeshStandardMaterial;

  private started = false;
  private disposed = false;
  private frameId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private hudEmitAccum = 0;
  private notifSeq = 1;
  private notifications: (HudNotification & { timer: number })[] = [];

  private currentTarget: NpcEntity | null = null;
  private buildingColliders: BuildingColliderDef[] = [];
  private waterMesh: THREE.Mesh | null = null;

  constructor(container: HTMLElement, onHudUpdate: (state: GameHudState) => void) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.init().catch((err) => {
      console.error('FrontierEngine init failed:', err);
      this.emitHud('Error initializing physics engine.');
    });
  }

  private emitHud(loadingText = '') {
    if (this.disposed) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;

    let targetHud: TargetNpcHud | null = null;
    if (this.currentTarget && this.camera) {
      const npc = this.currentTarget;
      const p = this.getPlayerPos();
      _v1.set(npc.body.translation().x, npc.body.translation().y + 1.2, npc.body.translation().z);
      _v2.copy(_v1).project(this.camera);
      targetHud = {
        id: npc.id,
        name: npc.profile.name,
        role: npc.profile.role,
        health: Math.max(0, Math.round(npc.health)),
        maxHealth: npc.maxHealth,
        state: npc.state,
        disposition: Math.round(npc.disposition),
        armed: npc.armed,
        distance: Math.round(p.distanceTo(_v1)),
        screenX: (_v2.x * 0.5 + 0.5) * width,
        screenY: (-_v2.y * 0.5 + 0.5) * height,
      };
    }

    const speechBubbles: SpeechBubbleView[] = [];
    const pPos = this.getPlayerPos();
    if (this.camera) {
      for (const npc of this.npcs) {
        if (npc.speechTimer <= 0 || !npc.speechText) continue;
        const t = npc.body.translation();
        const dist = Math.hypot(t.x - pPos.x, t.z - pPos.z);
        if (dist > 36) continue;
        _v1.set(t.x, t.y + 1.45, t.z).project(this.camera);
        if (_v1.z < -1 || _v1.z > 1) continue;
        speechBubbles.push({
          id: npc.id,
          text: npc.speechText,
          name: npc.profile.name.split(' ')[0],
          x: (_v1.x * 0.5 + 0.5) * width,
          y: (-_v1.y * 0.5 + 0.5) * height,
          opacity: Math.min(1, npc.speechTimer * 1.4),
          tone: npc.speechTone,
        });
      }
    }

    const minimapBlips: MinimapBlip[] = [
      { x: 0, z: 0, kind: 'town' },
      { x: 118, z: -26, kind: 'camp' },
      { x: -98, z: 86, kind: 'town' },
      { x: 0, z: -118, kind: 'town' },
      { x: this.horsePos.x, z: this.horsePos.z, kind: 'horse' },
    ];
    for (const npc of this.npcs) {
      const t = npc.body.translation();
      if (npc.state === 'dead') {
        minimapBlips.push({ x: t.x, z: t.z, kind: 'dead' });
      } else if (npc.state === 'witness') {
        minimapBlips.push({ x: t.x, z: t.z, kind: 'witness' });
      } else if (npc.profile.role === 'sheriff' || npc.profile.role === 'deputy') {
        minimapBlips.push({ x: t.x, z: t.z, kind: 'law' });
      } else if (npc.profile.role === 'outlaw' || npc.state === 'shoot' || npc.state === 'fight') {
        minimapBlips.push({ x: t.x, z: t.z, kind: 'outlaw' });
      } else {
        minimapBlips.push({ x: t.x, z: t.z, kind: 'npc' });
      }
    }

    const alive = this.npcs.filter((n) => n.state !== 'dead').length;
    const nearestVeh = !this.activeVehicle ? this.findNearestVehicle(pPos.x, pPos.z, 5.2) : null;

    this.onHudUpdate({
      started: this.started,
      loading: !this.rapierWorld || loadingText.length > 0,
      loadingText,
      pointerLocked: this.pointerLocked,
      health: Math.round(this.health),
      maxHealth: this.maxHealth,
      stamina: Math.round(this.stamina),
      deadEye: Math.round(this.deadEye),
      deadEyeActive: this.deadEyeActive,
      ammo: this.ammo,
      maxAmmo: this.maxAmmo,
      reloading: this.reloading,
      money: this.money,
      honor: Math.round(this.honor),
      wantedLevel: this.wantedLevel,
      bounty: this.bounty,
      witnessActive: !!this.witnessNpc && this.witnessNpc.state === 'witness',
      witnessProgress: this.witnessProgress,
      witnessLabel: this.witnessNpc ? `${this.witnessNpc.profile.name.split(' ')[0]} reporting crime` : '',
      ridingHorse: !!this.activeVehicle,
      nearHorse: !!nearestVeh,
      vehicleLabel: this.activeVehicle ? this.activeVehicle.label : nearestVeh ? nearestVeh.label : 'Car',
      vehicleDamage: this.activeVehicle ? Math.round(this.activeVehicle.damage) : 0,
      activeWeapon: this.activeWeapon,
      playerX: pPos.x,
      playerZ: pPos.z,
      playerYaw: this.cameraYaw,
      regionName: getRegionName(pPos.x, pPos.z),
      speed: this.activeVehicle ? Math.abs(Math.round(this.activeVehicle.speed * 2.237)) : 0,
      npcAliveCount: alive,
      npcTotalCount: this.npcs.length,
      timePreset: this.timePreset,
      soundMuted: this.audio.muted,
      isAiming: this.isAiming,
      targetNpc: targetHud,
      speechBubbles,
      notifications: this.notifications.map(({ id, text, kind }) => ({ id, text, kind })),
      minimapBlips,
      hitMarker: this.hitMarker,
      damageFlash: this.damageFlash,
      playerDead: this.playerDead,
      playerRagdolled: this.playerRagdoll !== null,
      deathFade: this.deathFade,
      customizeOpen: this.customizeOpen,
      appearance: { ...this.playerAppearance },
    });
  }

  private pushNotif(text: string, kind: HudNotification['kind'] = 'info') {
    this.notifications.unshift({ id: this.notifSeq++, text, kind, timer: 3.4 });
    if (this.notifications.length > 4) this.notifications.pop();
  }

  private async init() {
    this.emitHud('Loading Rapier3D physics & frontier terrain…');

    // Software WebGL check from renderer string (never UA)
    this.isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    // Initialize Three.js renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(this.container.clientWidth || window.innerWidth, this.container.clientHeight || window.innerHeight);
    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    // WebGL context loss safety
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
    });

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      60,
      (this.container.clientWidth || window.innerWidth) / (this.container.clientHeight || window.innerHeight),
      0.2,
      1100,
    );

    // Studio environment reflection for metallic revolvers, badges, brass
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.textures = createFrontierTextures(this.renderer.capabilities.getMaxAnisotropy());

    // Lighting rig (configured by preset)
    this.hemiLight = new THREE.HemisphereLight(0xffcf99, 0x5c3a21, 0.85);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffb870, 2.3);
    this.sunLight.position.set(70, 52, 48);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    const d = 62;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 200;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight(0x88b4e6, 0.45);
    this.rimLight.position.set(-55, 28, -50);
    this.scene.add(this.rimLight);

    this.fog = new THREE.FogExp2(0xd89d6d, 0.0046);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(0xd89d6d);

    this.muzzleLight = new THREE.PointLight(0xffb84d, 0, 14, 2);
    this.scene.add(this.muzzleLight);

    this.particleGeo = new THREE.DodecahedronGeometry(1, 0);
    for (let i = 0; i < 96; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 });
      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.particlePool.push({
        active: false,
        mesh,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        baseOpacity: 1,
        gravity: 0,
        grow: 0,
      });
    }

    // Pre-allocated pooled voxel gore cubes (per-slot reusable material so exact carved voxel colors render with zero GC!)
    this.voxelGeo = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < 120; i++) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.22, metalness: 0.12 });
      const mesh = new THREE.Mesh(this.voxelGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.voxelPool.push({
        active: false,
        mesh,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        bounces: 0,
        isBlood: true,
        size: 0.08,
      });
    }

    // Pre-allocated pooled flat glossy blue voxel blood splatter tiles on the ground
    this.splatterGeo = new THREE.BoxGeometry(1, 0.025, 1);
    this.splatterMat = new THREE.MeshStandardMaterial({ color: 0x0b52b8, roughness: 0.22, metalness: 0.14 });
    for (let i = 0; i < 42; i++) {
      const mesh = new THREE.Mesh(this.splatterGeo, this.splatterMat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.splatterPool.push({ active: false, mesh, life: 0 });
    }

    // Pre-allocated pooled spinning 3D brass casings, shotgun hulls, and dropped magazines
    const casingGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.042, 6);
    for (let i = 0; i < 64; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xd9a841,
        metalness: 0.9,
        roughness: 0.25,
      });
      const mesh = new THREE.Mesh(casingGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.casingPool.push({
        active: false,
        mesh,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        life: 0,
        maxLife: 4.0,
        bounces: 0,
        isMag: false,
        isShell: false,
      });
    }

    // Initialize Rapier3D WASM + real Box3D.wasm for sticky/dripping blue voxel blood!
    this.bloodSystem = new Box3DBloodSystem(this.scene);
    await Promise.all([RAPIER.init(), this.bloodSystem.init()]);
    this.rapierWorld = new RAPIER.World({ x: 0, y: -19.62, z: 0 });

    // Build terrain, town, props, player, horse, NPCs
    this.buildTerrain();
    this.buildTownAndLandmarks();
    this.buildLassoLine();
    this.spawnPlayer();
    this.spawnHorse();
    this.spawnWorldProps();
    this.spawnNpcs();
    this.applyTimePreset(this.timePreset);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.emitHud('');
    this.lastTime = performance.now();
    this.tick();
  }

  private buildTerrain() {
    const seg = HEIGHTFIELD_SUBDIVISIONS;
    const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, seg, seg);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = groundHeightAt(x, z);
      pos.setY(i, h);

      if (isWaterAt(x, z)) {
        c.setHex(0x3a4a58); // lakebed stone
      } else if (isRoadMarking(x, z)) {
        c.setHex(0xd4b13f); // painted yellow boulevard divider
      } else if (isOnRoad(x, z)) {
        c.setHex(0x2f343b); // dark urban asphalt road
      } else if (isSidewalk(x, z)) {
        c.setHex(0x90969f); // concrete sidewalk / plaza
      } else if (h > 22) {
        c.setHex(0x5d6770); // high granite ridge
      } else if (h > 8) {
        c.setHex(0x4a6b48); // green hillside
      } else if (Math.hypot(x + 98, z - 86) < 62) {
        c.setHex(0x4a7846); // Westside Park lush lawn
      } else if (Math.abs(x) < 185 && Math.abs(z) < 185) {
        c.setHex(0x6d747d); // urban concrete/lot base
      } else {
        c.setHex(0x54734d); // vast rolling suburban grass hills
      }
      // Subtle tint variation
      const jitter = (Math.sin(x * 0.21 + z * 0.17) * 0.035);
      c.offsetHSL(0, 0, jitter);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: this.textures.sandAlbedo,
      bumpMap: this.textures.sandBump,
      bumpScale: 0.18,
      roughness: 0.94,
      metalness: 0.0,
    });

    const terrainMesh = new THREE.Mesh(geo, terrainMat);
    terrainMesh.receiveShadow = true;
    this.scene.add(terrainMesh);

    // Build EXACT matching Rapier3D Heightfield Collider (column-major order)
    const nrows = seg;
    const ncols = seg;
    const heights = new Float32Array((nrows + 1) * (ncols + 1));
    for (let col = 0; col <= ncols; col++) {
      const x = -WORLD_HALF + (col / ncols) * WORLD_SIZE;
      for (let row = 0; row <= nrows; row++) {
        const z = -WORLD_HALF + (row / nrows) * WORLD_SIZE;
        heights[col * (nrows + 1) + row] = groundHeightAt(x, z);
      }
    }
    const hfDesc = RAPIER.ColliderDesc.heightfield(
      nrows,
      ncols,
      heights,
      { x: WORLD_SIZE, y: 1, z: WORLD_SIZE },
    )
      .setFriction(0.85)
      .setRestitution(0.05);
    this.rapierWorld.createCollider(hfDesc);

    // Westside Park Lake
    const waterGeo = new THREE.CircleGeometry(28, 36);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x2b6e94,
      roughness: 0.1,
      metalness: 0.45,
      transparent: true,
      opacity: 0.86,
    });
    this.waterMesh = new THREE.Mesh(waterGeo, waterMat);
    this.waterMesh.position.set(-98, -0.95, 86);
    this.scene.add(this.waterMesh);
  }

  private addStaticBoxCollider(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number) {
    const body = this.rapierWorld.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz),
    );
    const col = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.7);
    this.rapierWorld.createCollider(col, body);
    // Mirror tall walls, buildings, skyscrapers & jersey barriers into Box3D.wasm so blue voxel blood sticks & drips down them!
    if (this.bloodSystem && hy >= 0.45 && Math.max(hx, hz) >= 0.65) {
      this.bloodSystem.registerWall({ cx, cz, hx, hz, topY: cy + hy });
    }
  }

  private buildTownAndLandmarks() {
    const townSpecs = [
      // West side of Main Street (facing +X east)
      {
        x: -14.5, z: -10, width: 13, height: 7.4, depth: 10, facingX: 1,
        wallColor: 0xc2c8cf, trimColor: 0x2a313b, signTex: this.textures.signSaloon,
        hasBalcony: true,
      },
      {
        x: -14.2, z: 9, width: 10.5, height: 4.8, depth: 8.5, facingX: 1,
        wallColor: 0x5c728a, trimColor: 0x1f2833, signTex: this.textures.signSheriff,
        isJail: true,
      },
      {
        x: -14.2, z: -26, width: 10, height: 5.2, depth: 8.5, facingX: 1,
        wallColor: 0x9fa7b0, trimColor: 0x2b323b, signTex: this.textures.signStore,
      },
      // East side of Main Street (facing -X west)
      {
        x: 14.5, z: -10, width: 11.5, height: 6.4, depth: 9.5, facingX: -1,
        wallColor: 0xd0d4d8, trimColor: 0x222933, signTex: this.textures.signBank,
        hasBalcony: true,
      },
      {
        x: 14.2, z: 9.5, width: 10, height: 4.6, depth: 8.2, facingX: -1,
        wallColor: 0x8b949e, trimColor: 0x262c34, signTex: this.textures.signStore,
      },
      {
        x: 14.2, z: 25, width: 9.5, height: 4.4, depth: 8, facingX: -1,
        wallColor: 0x6f7b87, trimColor: 0x1e242c, signTex: this.textures.signSheriff,
      },
    ];

    for (const spec of townSpecs) {
      const y = groundHeightAt(spec.x, spec.z);
      const built = buildFrontierBuilding({ ...spec, y }, this.textures);
      this.scene.add(built.group);
      this.lanternLights.push(...built.lanternLights);
      this.buildingColliders.push(built.collider);
      this.addStaticBoxCollider(
        built.collider.cx,
        built.collider.cy,
        built.collider.cz,
        built.collider.hx,
        built.collider.hy,
        built.collider.hz,
      );
    }

    // Steel water tower & cell/radio tower framing Downtown
    const wt = buildWaterTower(-26, groundHeightAt(-26, 28), 28, this.textures);
    this.scene.add(wt);
    this.addStaticBoxCollider(-26, groundHeightAt(-26, 28) + 3.8, 28, 2.1, 3.8, 2.1);

    const wm = buildWindmill(26, groundHeightAt(26, -28), -28, this.textures);
    this.scene.add(wm.group);
    this.windmillBlades = wm.blades;
    this.addStaticBoxCollider(26, groundHeightAt(26, -28) + 6.0, -28, 1.35, 6.0, 1.35);

    // Modern Financial Skyline District (north) + outer towers
    const towerSpecs: [number, number, number, number, number, number, number][] = [
      [-32, -84, 22, 46, 20, 0x3b82f6, 0x1e293b],
      [32, -88, 20, 58, 22, 0x0ea5e9, 0x1f2a37],
      [-34, -128, 24, 38, 18, 0x60a5fa, 0x2a3340],
      [34, -134, 22, 66, 20, 0x38bdf8, 0x17202b],
      [-84, -92, 22, 34, 22, 0x818cf8, 0x252e3a],
      [84, -90, 24, 42, 20, 0x06b6d4, 0x1f2937],
      [-86, -142, 20, 52, 22, 0x3b82f6, 0x1c2530],
      [86, -144, 26, 36, 22, 0x22d3ee, 0x26313e],
      // Southside Plaza mid-rise apartments & offices
      [-32, 86, 22, 18, 16, 0x94a3b8, 0x374151],
      [34, 88, 24, 22, 16, 0x7dd3fc, 0x2b3644],
      [36, 134, 22, 16, 18, 0xfbbf24, 0x333b45],
      [-34, 136, 20, 24, 18, 0x60a5fa, 0x2d3748],
      // Westwood Avenue offices
      [-88, -28, 22, 20, 18, 0x38bdf8, 0x28323e],
      [-132, -26, 20, 26, 20, 0x93c5fd, 0x1f2937],
      // Far perimeter skyline silhouettes inside ring road
      [144, -98, 22, 32, 22, 0x38bdf8, 0x1f2937],
      [-146, -98, 24, 30, 20, 0x60a5fa, 0x232d3a],
      [140, 118, 24, 20, 20, 0x94a3b8, 0x303842],
    ];
    for (const [tx, tz, tw, th, td, accent, tint] of towerSpecs) {
      const ty = groundHeightAt(tx, tz);
      this.scene.add(buildSkyscraper(tx, ty, tz, tw, th, td, accent, tint));
      this.addStaticBoxCollider(tx, ty + th / 2, tz, tw / 2, th / 2, td / 2);
    }

    // Industrial Freight Yard (east): shipping containers & concrete barriers
    const containerPalette = [0x1d4ed8, 0xd97706, 0xb91c1c, 0x374151, 0x0f766e, 0x4b5563];
    const containerSpots: [number, number, number, number][] = [
      [82, -16, 0, 0],
      [86, -16, 0, 0],
      [96, -18, 0, Math.PI / 2],
      [96, -34, 0, Math.PI / 2],
      [112, -16, 0, 0],
      [116, -16, 0, 0],
      [114, -16, 2.6, 0], // stacked container!
      [128, -20, 0, 0],
      [128, -36, 0, Math.PI / 2],
      [144, -18, 0, 0],
      [144, -36, 0, 0],
      [148, -36, 0, 0],
      [104, 18, 0, Math.PI / 2],
      [124, 24, 0, 0],
    ];
    containerSpots.forEach(([cx, cz, cyOff, rot], idx) => {
      const base = groundHeightAt(cx, cz) + cyOff;
      this.scene.add(
        buildShippingContainer(cx, base, cz, rot, containerPalette[idx % containerPalette.length]),
      );
      const hx = Math.abs(Math.sin(rot)) > 0.5 ? 3.4 : 1.3;
      const hz = Math.abs(Math.sin(rot)) > 0.5 ? 1.3 : 3.4;
      this.addStaticBoxCollider(cx, base + 1.3, cz, hx, 1.3, hz);
    });

    // LED street lamp posts lining the main N–S Boulevard & E–W Avenue
    const lampCoords: [number, number][] = [];
    for (let z = -165; z <= 165; z += 22) {
      if (Math.abs(z) < 8) continue;
      lampCoords.push([-9.6, z], [9.6, z]);
    }
    for (let x = -150; x <= 150; x += 28) {
      if (Math.abs(x) < 18) continue;
      lampCoords.push([x, -8.8], [x, 8.8]);
    }
    for (const [lx, lz] of lampCoords) {
      const ly = groundHeightAt(lx, lz);
      const hp = buildHitchingPost(lx, ly, lz, 0, this.textures);
      this.scene.add(hp);
      const poleBody = this.rapierWorld.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(lx, ly + 2.6, lz),
      );
      this.rapierWorld.createCollider(RAPIER.ColliderDesc.cylinder(2.6, 0.16).setFriction(0.6), poleBody);
    }

    // Real Rapier3D dynamic driveable & crashable cars across Downtown, Plaza, and Boulevards!
    const parkedCars: [number, number, number][] = [
      [22, 4, 0.35],
      [-23, -18, 1.1],
      [84, -18, -0.5],
      [-74, 58, 0.85],
      [-5.6, -42, 0],
      [5.6, -68, Math.PI],
      [-5.6, -108, 0],
      [5.6, -142, Math.PI],
      [5.6, 42, Math.PI],
      [-5.6, 76, 0],
      [5.6, 114, Math.PI],
      [28, -5.0, Math.PI / 2],
      [-32, 5.0, -Math.PI / 2],
      [72, 5.0, Math.PI / 2],
      [-68, -5.0, -Math.PI / 2],
      [148, 5.0, Math.PI / 2],
      [-148, -5.0, -Math.PI / 2],
    ];
    for (const [wx, wz, rot] of parkedCars) {
      this.spawnSedanVehicle(wx, wz, rot);
    }

    // Concrete jersey road barriers framing Downtown & Industrial Yard
    const barriers: [number, number, number][] = [
      [-10.2, 24, Math.PI / 2],
      [10.2, 24, Math.PI / 2],
      [-10.2, -32, Math.PI / 2],
      [10.2, -32, Math.PI / 2],
      [62, -22, 0],
      [62, -30, 0],
      [164, -22, 0],
      [164, -30, 0],
    ];
    for (const [bx, bz, brot] of barriers) {
      const by = groundHeightAt(bx, bz);
      this.scene.add(buildJerseyBarrier(bx, by, bz, brot));
      this.addStaticBoxCollider(bx, by + 0.5, bz, 1.4, 0.5, 0.4);
    }

    // Burn barrels in the Industrial Freight Yard & Westside Park edge (with real colliders)
    const barrelEastY = groundHeightAt(86, -26);
    const barrelEast = buildCampfire(86, barrelEastY, -26);
    this.scene.add(barrelEast.group);
    this.campfireLight = barrelEast.light;
    this.campfireFlames = barrelEast.flames;
    const ebBody = this.rapierWorld.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(86, barrelEastY + 0.55, -26));
    this.rapierWorld.createCollider(RAPIER.ColliderDesc.cylinder(0.55, 0.48), ebBody);

    const parkBarrelY = groundHeightAt(-78, 52);
    const parkBarrel = buildCampfire(-78, parkBarrelY, 52);
    this.scene.add(parkBarrel.group);
    this.campfireFlames.push(...parkBarrel.flames);
    const pbBody = this.rapierWorld.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(-78, parkBarrelY + 0.55, 52));
    this.rapierWorld.createCollider(RAPIER.ColliderDesc.cylinder(0.55, 0.48), pbBody);

    // Urban leafy street trees & Westside Park forest (with real trunk colliders!)
    for (let i = 0; i < 155; i++) {
      const angle = i * 2.39996;
      const dist = i < 42
        ? 22 + Math.sqrt(i / 42) * 44
        : 60 + Math.sqrt((i - 42) / 113) * 235;
      const x = i < 42 ? -98 + Math.cos(angle) * dist : Math.cos(angle) * dist;
      const z = i < 42 ? 86 + Math.sin(angle) * dist : Math.sin(angle) * dist;
      if (isOnRoad(x, z) || isWaterAt(x, z) || Math.hypot(x, z) < 38) continue;
      if (x > 60 && x < 175 && z > -50 && z < 40) continue; // keep freight yard clear
      if (z < -62 && Math.abs(x) < 160 && Math.abs(x) > 14 && Math.abs(z) % 45 > 12) continue; // keep skyline towers clear
      const y = groundHeightAt(x, z);
      const scale = 0.85 + (i % 6) * 0.16;
      const tree = buildUrbanTree(scale);
      tree.position.set(x, y - 0.08, z);
      tree.rotation.y = angle;
      this.scene.add(tree);

      const tBody = this.rapierWorld.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(x, y + 1.4 * scale, z),
      );
      this.rapierWorld.createCollider(
        RAPIER.ColliderDesc.cylinder(1.4 * scale, 0.28 * scale).setFriction(0.6),
        tBody,
      );
    }

    // Lush green park hedges / bushes via fast InstancedMesh
    const bushGeo = new THREE.DodecahedronGeometry(0.65, 0);
    const bushMat = new THREE.MeshStandardMaterial({ color: 0x356438, roughness: 0.9 });
    const bushCount = 190;
    const bushInst = new THREE.InstancedMesh(bushGeo, bushMat, bushCount);
    const dummy = new THREE.Object3D();
    let placed = 0;
    for (let i = 0; i < bushCount * 2 && placed < bushCount; i++) {
      const a = i * 2.75;
      const dist = 42 + ((i * 23) % 240);
      const x = Math.cos(a) * dist;
      const z = Math.sin(a) * dist;
      if (isOnRoad(x, z) || isWaterAt(x, z)) continue;
      const y = groundHeightAt(x, z);
      dummy.position.set(x, y + 0.34, z);
      dummy.scale.set(0.95 + (i % 4) * 0.25, 0.72, 0.95 + (i % 3) * 0.22);
      dummy.rotation.y = a;
      dummy.updateMatrix();
      bushInst.setMatrixAt(placed++, dummy.matrix);
    }
    bushInst.count = placed;
    bushInst.computeBoundingSphere();
    this.scene.add(bushInst);
  }

  private buildLassoLine() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.lassoPositions, 3));
    const mat = new THREE.LineBasicMaterial({ color: 0xe6c382, linewidth: 2 });
    this.lassoLine = new THREE.Line(geo, mat);
    this.lassoLine.visible = false;
    this.lassoLine.frustumCulled = false;
    this.scene.add(this.lassoLine);
  }

  private syncProfileFromAppearance() {
    PLAYER_PROFILE.name = this.playerAppearance.name;
    PLAYER_PROFILE.coatColor = this.playerAppearance.coatColor;
    PLAYER_PROFILE.shirtColor = this.playerAppearance.shirtColor;
    PLAYER_PROFILE.pantsColor = this.playerAppearance.pantsColor;
    PLAYER_PROFILE.skinColor = this.playerAppearance.skinColor;
    PLAYER_PROFILE.hatColor = this.playerAppearance.hatColor;
    PLAYER_PROFILE.hasMustache = this.playerAppearance.hasMustache;
    PLAYER_PROFILE.bandanaColor = this.playerAppearance.hasMask ? this.playerAppearance.maskColor : null;
  }

  private spawnPlayer() {
    this.syncProfileFromAppearance();
    this.playerRig = buildHumanoidRig(
      PLAYER_PROFILE,
      this.textures.contactShadow,
      -1,
      true,
      this.playerAppearance,
    );
    this.scene.add(this.playerRig.root);

    const startY = groundHeightAt(0, 18) + 1.1;
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, startY, 18)
      .lockRotations()
      .setLinearDamping(4.0);
    this.playerBody = this.rapierWorld.createRigidBody(desc);
    const col = RAPIER.ColliderDesc.capsule(0.45, 0.42)
      .setFriction(0.1)
      .setMass(75);
    this.playerCollider = this.rapierWorld.createCollider(col, this.playerBody);
    this.playerRig.root.position.set(0, groundHeightAt(0, 18), 18);
    this.playerRig.root.rotation.y = this.playerYaw;
  }

  public setCustomizeOpen(open: boolean) {
    this.customizeOpen = open;
    if (open && this.pointerLocked) {
      document.exitPointerLock();
    }
    this.emitHud('');
  }

  public toggleCustomizeOpen() {
    this.setCustomizeOpen(!this.customizeOpen);
  }

  public setPlayerAppearance(next: PlayerAppearance) {
    this.playerAppearance = {
      ...next,
      name: next.name.trim() ? next.name.slice(0, 20) : DEFAULT_PLAYER_APPEARANCE.name,
    };
    try {
      localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(this.playerAppearance));
    } catch {
      // Ignore storage quota errors
    }
    this.syncProfileFromAppearance();
    if (!this.playerRig || !this.textures) {
      this.emitHud('');
      return;
    }

    const wasRagdoll = !!this.playerRagdoll;
    if (wasRagdoll && this.playerRagdoll) {
      this.playerRagdoll.restore();
      this.playerRagdoll = null;
      this.playerBody.setEnabled(true);
    }

    const prevPos = this.playerRig.root.position.clone();
    const prevRot = this.playerRig.root.rotation.clone();
    const prevVis = this.playerRig.root.visible;
    this.scene.remove(this.playerRig.root);

    this.playerRig = buildHumanoidRig(
      PLAYER_PROFILE,
      this.textures.contactShadow,
      -1,
      true,
      this.playerAppearance,
    );
    this.playerRig.root.position.copy(prevPos);
    this.playerRig.root.rotation.copy(prevRot);
    this.playerRig.root.visible = prevVis;
    this.playerRig.revolver.visible = this.activeWeapon === 'revolver';
    this.playerRig.deagle.visible = this.activeWeapon === 'deagle';
    this.playerRig.shotgun.visible = this.activeWeapon === 'shotgun';
    this.playerRig.repeater.visible = this.activeWeapon === 'repeater';
    this.scene.add(this.playerRig.root);

    this.emitHud('');
  }

  private spawnSedanVehicle(x: number, z: number, yaw: number) {
    const baseY = groundHeightAt(x, z);
    const halfW = 0.96;
    const halfH = 0.42;
    const halfL = 2.15;
    const wheelRadius = 0.38;
    const suspRest = 0.42;
    const spawnY = baseY + 0.92;

    const rig = buildSedanRig(0, 0, 0, 0);
    const root = rig.root;
    root.position.set(x, spawnY, z);
    root.rotation.y = yaw;
    this.scene.add(root);

    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const body = this.rapierWorld.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, spawnY, z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinearDamping(0.12)
        .setAngularDamping(0.85)
        .setCanSleep(true),
    );
    // Raise chassis collider slightly above tire bottoms so Rapier's raycast suspension carries the car
    const col = RAPIER.ColliderDesc.cuboid(halfW, halfH, halfL)
      .setTranslation(0, 0.16, 0)
      .setFriction(0.35)
      .setRestitution(0.12)
      .setMass(1350);
    const chassisCollider = this.rapierWorld.createCollider(col, body);

    const controller = this.rapierWorld.createVehicleController(body);
    controller.indexUpAxis = 1;
    controller.setIndexForwardAxis = 2;

    const wheelConn = [
      { x: -0.96, y: -0.05, z: 1.32 },
      { x: 0.96, y: -0.05, z: 1.32 },
      { x: -0.96, y: -0.05, z: -1.32 },
      { x: 0.96, y: -0.05, z: -1.32 },
    ];
    for (let i = 0; i < 4; i++) {
      controller.addWheel(
        wheelConn[i],
        { x: 0, y: -1, z: 0 },
        { x: -1, y: 0, z: 0 },
        suspRest,
        wheelRadius,
      );
      controller.setWheelSuspensionStiffness(i, 38);
      controller.setWheelSuspensionCompression(i, 4.4);
      controller.setWheelSuspensionRelaxation(i, 5.4);
      controller.setWheelMaxSuspensionTravel(i, 0.35);
      controller.setWheelMaxSuspensionForce(i, 45000);
      controller.setWheelFrictionSlip(i, 3.2);
      controller.setWheelSideFrictionStiffness(i, 1.65);
      rig.wheels[i].rotation.order = 'YXZ';
    }

    const labels = ['Sedan', 'Coupe', 'Cruiser', 'Hatch', 'GT'];
    const veh: PhysicsVehicle = {
      id: this.vehicles.length,
      kind: 'sedan',
      label: labels[this.vehicles.length % labels.length],
      root,
      body,
      chassisCollider,
      controller,
      wheelConn,
      wheelRadius,
      suspRest,
      steerAngle: 0,
      mass: 1350,
      halfW,
      halfH: 0.68,
      halfL,
      maxSpeed: 30,
      boostSpeed: 40,
      engineForce: 4200,
      maxBrake: 85,
      wheels: rig.wheels,
      sedanRig: rig,
      damage: 0,
      smokeTimer: 0,
      crashCooldown: 0,
      prevVel: new THREE.Vector3(),
      hasPrevVel: false,
      homePos: new THREE.Vector3(x, spawnY, z),
      homeYaw: yaw,
      speed: 0,
      whistleTarget: false,
    };

    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.userData.vehicleRef = veh;
        this.hitMeshes.push(obj);
      }
    });
    this.vehicles.push(veh);
  }

  private spawnHorse() {
    this.horseRig = buildHorseRig(this.textures.contactShadow);
    const x = -4.2;
    const z = 12.5;
    const baseY = groundHeightAt(x, z);
    const halfW = 0.62;
    const halfH = 0.30;
    const halfL = 1.05;
    const wheelRadius = 0.38;
    const suspRest = 0.34;
    const spawnY = baseY + 0.78;

    const vehRoot = new THREE.Group();
    // Offset horseRig so body (at local y=0.66) sits cleanly at vehRoot origin y=0
    this.horseRig.root.position.set(0, -0.66, 0);
    vehRoot.add(this.horseRig.root);
    vehRoot.position.set(x, spawnY, z);
    vehRoot.rotation.y = this.horseYaw;
    this.scene.add(vehRoot);

    this.horsePos.set(x, spawnY, z);

    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.horseYaw);
    const body = this.rapierWorld.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, spawnY, z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinearDamping(0.14)
        .setAngularDamping(1.0),
    );
    const col = RAPIER.ColliderDesc.cuboid(halfW, halfH, halfL)
      .setTranslation(0, 0.16, 0)
      .setFriction(0.35)
      .setRestitution(0.15)
      .setMass(360);
    const chassisCollider = this.rapierWorld.createCollider(col, body);

    const controller = this.rapierWorld.createVehicleController(body);
    controller.indexUpAxis = 1;
    controller.setIndexForwardAxis = 2;

    const wheelConn = [
      { x: -0.58, y: 0.02, z: 0.64 },
      { x: 0.58, y: 0.02, z: 0.64 },
      { x: -0.58, y: 0.02, z: -0.64 },
      { x: 0.58, y: 0.02, z: -0.64 },
    ];
    for (let i = 0; i < 4; i++) {
      controller.addWheel(
        wheelConn[i],
        { x: 0, y: -1, z: 0 },
        { x: -1, y: 0, z: 0 },
        suspRest,
        wheelRadius,
      );
      controller.setWheelSuspensionStiffness(i, 32);
      controller.setWheelSuspensionCompression(i, 3.8);
      controller.setWheelSuspensionRelaxation(i, 4.8);
      controller.setWheelMaxSuspensionTravel(i, 0.30);
      controller.setWheelMaxSuspensionForce(i, 16000);
      controller.setWheelFrictionSlip(i, 3.0);
      controller.setWheelSideFrictionStiffness(i, 1.5);
      this.horseRig.legs[i].rotation.order = 'YXZ';
    }

    const veh: PhysicsVehicle = {
      id: this.vehicles.length,
      kind: 'atv',
      label: 'Tactical ATV',
      root: vehRoot,
      body,
      chassisCollider,
      controller,
      wheelConn,
      wheelRadius,
      suspRest,
      steerAngle: 0,
      mass: 360,
      halfW,
      halfH: 0.56,
      halfL,
      maxSpeed: 26,
      boostSpeed: 36,
      engineForce: 1550,
      maxBrake: 32,
      wheels: this.horseRig.legs,
      atvRig: this.horseRig,
      damage: 0,
      smokeTimer: 0,
      crashCooldown: 0,
      prevVel: new THREE.Vector3(),
      hasPrevVel: false,
      homePos: new THREE.Vector3(x, spawnY, z),
      homeYaw: this.horseYaw,
      speed: 0,
      whistleTarget: false,
    };

    vehRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj !== this.horseRig.contactShadow) {
        obj.userData.vehicleRef = veh;
        this.hitMeshes.push(obj);
      }
    });
    this.atvVehicle = veh;
    this.vehicles.push(veh);
  }

  private findNearestVehicle(x: number, z: number, maxDist: number): PhysicsVehicle | null {
    let best: PhysicsVehicle | null = null;
    let bestDist = maxDist;
    for (const v of this.vehicles) {
      const vt = v.body.translation();
      const d = Math.hypot(vt.x - x, vt.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = v;
      }
    }
    return best;
  }

  private spawnWorldProps() {
    // Crates, wooden barrels, hay bales, and TNT bombs intentionally removed.
  }

  private spawnNpcs() {
    const spawns: [number, number][] = [
      [-6.8, 7.2],   // Sheriff near Sheriff's office
      [-5.6, 1.2],   // Deputy patrolling street
      [-6.6, -7.8],  // Barkeep outside Saloon
      [-2.5, -10.5], // Brawler Jed
      [-5.2, -16],   // Doc Pike
      [3.8, -6.5],   // Caleb Vance
      [4.2, 3.8],    // Ruth Callahan
      [1.8, -1.5],   // Harlan Brooks
      [83, -25],     // Outlaw Eli at Coyote Camp
      [88.5, -24],   // Outlaw Buckshot
      [85.5, -29],   // Outlaw Vespera
      [5.5, -22],    // Toby Mercer
      [7.2, 20.5],   // Marshal Ward
      [2.2, -15],    // Otis McBride
      [-3.5, 19.5],  // Clara Sterling
      [-76, 56],     // Gideon Shaw at Drywater Oasis
    ];

    NPC_PROFILES.forEach((profile, idx) => {
      const [sx, sz] = spawns[idx % spawns.length];
      const sy = groundHeightAt(sx, sz);
      const id = idx + 1;
      const rig = buildHumanoidRig(profile, this.textures.contactShadow, id, false);
      this.scene.add(rig.root);

      const desc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(sx, sy + 1.0, sz)
        .lockRotations()
        .setLinearDamping(1.8)
        .setAngularDamping(0.8);
      const body = this.rapierWorld.createRigidBody(desc);
      const collider = this.rapierWorld.createCollider(
        RAPIER.ColliderDesc.capsule(0.45, 0.38).setFriction(0.6).setRestitution(0.18).setMass(68),
        body,
      );

      const npc: NpcEntity = {
        id,
        profile,
        rig,
        body,
        collider,
        ragdoll: null,
        state: 'patrol',
        prevState: 'patrol',
        health: profile.role === 'sheriff' || profile.role === 'deputy' ? 120 : profile.role === 'outlaw' ? 105 : 85,
        maxHealth: profile.role === 'sheriff' || profile.role === 'deputy' ? 120 : profile.role === 'outlaw' ? 105 : 85,
        disposition: profile.role === 'outlaw' ? -35 : profile.role === 'brawler' ? -10 : 20,
        armed: profile.armed,
        hasHat: true,
        limping: false,
        yaw: Math.random() * Math.PI * 2,
        stateTimer: 2 + Math.random() * 4,
        ragdollTimer: 0,
        attackCooldown: 0.8 + Math.random() * 1.2,
        patrolTarget: new THREE.Vector3(sx, sy, sz),
        speechText: '',
        speechTimer: 0,
        speechTone: 'neutral',
        walkCycle: Math.random() * 10,
        robbable: true,
        witnessReported: false,
        homePos: new THREE.Vector3(sx, sy, sz),
        lastHitTime: -10,
        prevTorsoVel: new THREE.Vector3(),
        prevHeadVel: new THREE.Vector3(),
        hasPrevVel: false,
        impactAccum: 0,
        impactCooldown: 0,
        swearCooldown: 4 + Math.random() * 14,
        attackedPlayer: false,
        aggroTimer: 0,
      };

      this.npcs.push(npc);
      this.hitMeshes.push(...rig.hitMeshes);
    });
  }

  public start() {
    this.audio.unlock();
    this.started = true;
    this.requestMouseLock();
    this.pushNotif('Explore Red Mesa Downtown · Press E near the ATV or aim at any citizen', 'info');
    this.emitHud('');
  }

  public setTimePreset(preset: TimeOfDayPreset) {
    this.timePreset = preset;
    this.applyTimePreset(preset);
    this.emitHud('');
  }

  private applyTimePreset(preset: TimeOfDayPreset) {
    if (preset === 'noon') {
      this.sunLight.color.setHex(0xfff6e5);
      this.sunLight.intensity = 2.5;
      this.sunLight.position.set(85, 145, 70);
      this.hemiLight.color.setHex(0x9ec9f2);
      this.hemiLight.groundColor.setHex(0x4b5563);
      this.hemiLight.intensity = 0.95;
      this.rimLight.color.setHex(0xcbe0f5);
      this.rimLight.intensity = 0.45;
      this.scene.background = new THREE.Color(0x9ec5e6);
      this.fog.color.setHex(0xbcd3e3);
      this.fog.density = 0.0017;
      this.renderer.toneMappingExposure = 1.05;
      this.lanternLights.forEach((l) => (l.intensity = 1.2));
    } else if (preset === 'sunset') {
      this.sunLight.color.setHex(0xffb577);
      this.sunLight.intensity = 2.3;
      this.sunLight.position.set(110, 48, 72);
      this.hemiLight.color.setHex(0xc4d4e8);
      this.hemiLight.groundColor.setHex(0x2f3640);
      this.hemiLight.intensity = 0.82;
      this.rimLight.color.setHex(0x7aa9e6);
      this.rimLight.intensity = 0.52;
      this.scene.background = new THREE.Color(0xd29c79);
      this.fog.color.setHex(0xcfa083);
      this.fog.density = 0.0022;
      this.renderer.toneMappingExposure = 1.08;
      this.lanternLights.forEach((l) => (l.intensity = 4.8));
    } else {
      this.sunLight.color.setHex(0x8daee0);
      this.sunLight.intensity = 0.78;
      this.sunLight.position.set(-70, 95, -60);
      this.hemiLight.color.setHex(0x3a527a);
      this.hemiLight.groundColor.setHex(0x161b22);
      this.hemiLight.intensity = 0.45;
      this.rimLight.color.setHex(0x60a5fa);
      this.rimLight.intensity = 0.3;
      this.scene.background = new THREE.Color(0x0f172a);
      this.fog.color.setHex(0x0f172a);
      this.fog.density = 0.0028;
      this.renderer.toneMappingExposure = 1.28;
      this.lanternLights.forEach((l) => (l.intensity = 14));
    }
  }

  public toggleMute() {
    this.audio.unlock();
    this.audio.setMuted(!this.audio.muted);
    this.emitHud('');
  }

  public setWeapon(w: ActiveWeapon) {
    if (this.activeWeapon === w) return;
    this.activeWeapon = w;
    this.reloading = false;
    this.reloadTimer = 0;
    this.pumpAnimTimer = 0;
    this.slideKick = 0;
    this.drawProgress = 0;
    if (w !== 'lasso') {
      this.releaseLasso();
    }
    if (w === 'revolver' || w === 'deagle' || w === 'shotgun' || w === 'repeater') {
      this.ammo = this.weaponAmmo[w];
      this.maxAmmo = this.weaponMaxAmmo[w];
      this.audio.playSlideRack();
    }
    this.playerRig.revolver.visible = w === 'revolver';
    this.playerRig.deagle.visible = w === 'deagle';
    this.playerRig.shotgun.visible = w === 'shotgun';
    this.playerRig.repeater.visible = w === 'repeater';
    this.playerRig.muzzleFlash.visible = false;
    this.emitHud('');
  }

  public toggleDeadEye() {
    this.audio.unlock();
    if (this.deadEyeActive) {
      this.deadEyeActive = false;
      this.audio.playDeadEye(false);
    } else if (this.deadEye > 14) {
      this.deadEyeActive = true;
      this.audio.playDeadEye(true);
    }
    this.emitHud('');
  }

  public whistleHorse() {
    this.audio.unlock();
    this.audio.playWhistle();
    if (!this.activeVehicle && this.atvVehicle) {
      this.atvVehicle.whistleTarget = true;
      this.atvVehicle.body.wakeUp();
      this.pushNotif('Called your ATV', 'info');
    }
  }

  public toggleMountHorse() {
    if (this.activeVehicle) {
      const v = this.activeVehicle;
      const vt = v.body.translation();
      const vr = v.body.rotation();
      const side = _v1.set(1, 0, 0).applyQuaternion(_quat.set(vr.x, vr.y, vr.z, vr.w)).normalize();
      const exitX = vt.x + side.x * (v.halfW + 1.15);
      const exitZ = vt.z + side.z * (v.halfW + 1.15);
      this.activeVehicle = null;
      this.ridingHorse = false;
      this.playerCollider.setEnabled(true);
      this.playerBody.setTranslation({ x: exitX, y: groundHeightAt(exitX, exitZ) + 1.05, z: exitZ }, true);
      this.playerBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.playerRig.root.visible = true;
      this.resetPlayerRigPose();
      this.pushNotif(`Exited ${v.label}`, 'info');
    } else {
      const p = this.getPlayerPos();
      const veh = this.findNearestVehicle(p.x, p.z, 5.2);
      if (veh) {
        this.activeVehicle = veh;
        this.ridingHorse = true;
        veh.whistleTarget = false;
        veh.body.wakeUp();
        const vr = veh.body.rotation();
        const fwd = _v1.set(0, 0, 1).applyQuaternion(_quat.set(vr.x, vr.y, vr.z, vr.w));
        this.cameraYaw = Math.atan2(fwd.x, fwd.z) + Math.PI;
        this.playerCollider.setEnabled(false);
        this.playerRig.root.visible = veh.kind === 'atv';
        this.pushNotif(`Driving ${veh.label} · Shift Boost · Space Drift`, 'info');
      }
    }
    this.emitHud('');
  }

  public resetWorld() {
    this.audio.unlock();
    this.health = this.maxHealth;
    this.stamina = 100;
    this.deadEye = 100;
    this.deadEyeActive = false;
    this.weaponAmmo.revolver = this.weaponMaxAmmo.revolver;
    this.weaponAmmo.deagle = this.weaponMaxAmmo.deagle;
    this.weaponAmmo.shotgun = this.weaponMaxAmmo.shotgun;
    this.weaponAmmo.repeater = this.weaponMaxAmmo.repeater;
    if (
      this.activeWeapon === 'revolver' ||
      this.activeWeapon === 'deagle' ||
      this.activeWeapon === 'shotgun' ||
      this.activeWeapon === 'repeater'
    ) {
      this.ammo = this.weaponAmmo[this.activeWeapon];
      this.maxAmmo = this.weaponMaxAmmo[this.activeWeapon];
    }
    this.reloading = false;
    for (const v of this.voxelPool) {
      v.active = false;
      v.mesh.visible = false;
    }
    for (const s of this.splatterPool) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const c of this.casingPool) {
      c.active = false;
      c.mesh.visible = false;
    }
    this.bloodSystem?.clear();
    this.wantedLevel = 0;
    this.bounty = 0;
    this.honor = 15;
    this.playerDead = false;
    this.deathFade = 0;
    this.activeVehicle = null;
    this.ridingHorse = false;
    this.playerCollider.setEnabled(true);
    this.playerRig.root.visible = true;
    this.resetPlayerRigPose();
    if (this.playerRagdoll) {
      this.playerRagdoll.restore();
      this.playerRagdoll = null;
      this.playerBody.setEnabled(true);
    }
    this.releaseLasso();
    this.witnessNpc = null;
    this.witnessProgress = 0;
    this.underAttackTimer = 0;

    this.playerBody.setTranslation({ x: 0, y: groundHeightAt(0, 18) + 1.1, z: 18 }, true);
    this.playerBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.prevPlayerVy = 0;
    this.playerWasGrounded = true;
    this.hasPlayerPrevVel = false;
    this.playerImpactAccum = 0;
    this.playerImpactCooldown = 0;
    this.cameraYaw = Math.PI;
    this.playerYaw = Math.PI;

    // Reset all physics cars & ATV cleanly (fix crashes, paint, dents)
    for (const v of this.vehicles) {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), v.homeYaw);
      v.body.setTranslation({ x: v.homePos.x, y: v.homePos.y, z: v.homePos.z }, true);
      v.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
      v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      v.damage = 0;
      v.speed = 0;
      v.hasPrevVel = false;
      v.crashCooldown = 0;
      v.whistleTarget = false;
      v.steerAngle = 0;
      for (let i = 0; i < 4; i++) {
        v.controller.setWheelEngineForce(i, 0);
        v.controller.setWheelBrake(i, v.maxBrake * 0.25);
        v.controller.setWheelSteering(i, 0);
      }
      if (v.sedanRig) {
        v.sedanRig.paintMat.color.setHex(v.sedanRig.baseColorHex);
        v.sedanRig.lowerMesh.scale.set(1, 1, 1);
        v.sedanRig.cabinMesh.scale.set(1, 1, 1);
        v.sedanRig.windowsMesh.scale.set(1, 1, 1);
        v.sedanRig.bodyGroup.rotation.set(0, 0, 0);
      }
    }

    // Reset NPCs
    for (const npc of this.npcs) {
      if (npc.ragdoll) {
        npc.ragdoll.restore();
        npc.ragdoll = null;
      }
      npc.body.setEnabled(true);
      npc.collider.setEnabled(true);
      npc.state = 'patrol';
      npc.health = npc.maxHealth;
      npc.limping = false;
      npc.hasHat = true;
      npc.rig.hat.visible = true;
      npc.armed = npc.profile.armed;
      npc.rig.revolver.visible = npc.armed;
      npc.robbable = true;
      npc.witnessReported = false;
      npc.speechTimer = 0;
      npc.hasPrevVel = false;
      npc.impactAccum = 0;
      npc.impactCooldown = 0;
      npc.attackedPlayer = false;
      npc.aggroTimer = 0;
      if (npc.rig.voxelSet) {
        for (const vp of npc.rig.voxelSet.all) vp.reset();
      }
      npc.disposition = npc.profile.role === 'outlaw' ? -35 : 20;
      npc.body.lockRotations(true, true);
      npc.body.setTranslation({ x: npc.homePos.x, y: npc.homePos.y + 1.0, z: npc.homePos.z }, true);
      npc.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      npc.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      npc.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    }

    // Clear temporary hats/guns
    this.props = this.props.filter((p) => {
      if (p.kind === 'hat' || p.kind === 'gun' || p.kind === 'debris') {
        this.scene.remove(p.mesh);
        this.rapierWorld.removeRigidBody(p.body);
        return false;
      }
      return true;
    });

    this.pushNotif('World reset · Everyone is back in Red Mesa Downtown', 'info');
    this.emitHud('');
  }

  public triggerAction(action: InteractionAction) {
    this.audio.unlock();
    if (!this.started || this.playerDead) return;
    if (action === 'lasso') {
      if (this.lassoTarget) {
        this.releaseLasso();
        return;
      }
      this.throwLasso();
      return;
    }

    const npc = this.currentTarget || this.findBestTarget(10);
    if (!npc || npc.state === 'dead') {
      if (action === 'shove') {
        this.audio.playImpact(0.5);
        this.swingPlayerArm();
      }
      return;
    }

    this.currentTarget = npc;
    if (action === 'greet') {
      this.handleGreet(npc);
    } else if (action === 'antagonize') {
      this.handleAntagonize(npc);
    } else if (action === 'shove') {
      this.handleShove(npc);
    } else if (action === 'rob') {
      this.handleRob(npc);
    }
  }

  private speak(npc: NpcEntity, text: string, tone: NpcEntity['speechTone'], duration = 3.2) {
    npc.speechText = text;
    npc.speechTone = tone;
    npc.speechTimer = duration;
  }

  private handleGreet(npc: NpcEntity) {
    if (npc.state === 'ragdoll' || npc.state === 'lassoed') return;
    this.swingPlayerArm();
    npc.disposition = Math.min(100, npc.disposition + 18);
    if (npc.profile.role === 'outlaw' || this.wantedLevel >= 2) {
      this.speak(npc, pickLine('greet_outlaw'), 'neutral');
    } else {
      this.speak(npc, pickLine('greet_friendly'), 'friendly');
      npc.state = 'greeted';
      npc.stateTimer = 2.6;
      this.adjustHonor(6, 'Reputation Up · Friendly Greeting');
    }
  }

  private handleAntagonize(npc: NpcEntity) {
    this.swingPlayerArm();
    npc.disposition = Math.max(-100, npc.disposition - 35);
    this.adjustHonor(-4, 'Reputation Down · Provocation');

    // If antagonizing a witness, intimidate them into silence!
    if (npc.state === 'witness') {
      this.speak(npc, pickLine('witness_intimidated'), 'panic', 3.4);
      npc.state = 'flee';
      npc.stateTimer = 6;
      this.witnessNpc = null;
      this.witnessProgress = 0;
      this.pushNotif('Witness intimidated into silence', 'clear');
      return;
    }

    if (npc.profile.temper + Math.random() * 0.35 > 0.72) {
      if (npc.armed) {
        this.speak(npc, pickLine('antagonize_hostile'), 'hostile');
        npc.state = 'shoot';
        npc.stateTimer = 14;
      } else {
        this.speak(npc, pickLine('fight'), 'hostile');
        npc.state = 'fight';
        npc.stateTimer = 14;
        this.markAggressor(npc);
      }
    } else {
      this.speak(npc, pickLine('antagonize_timid'), 'panic');
      npc.state = 'flee';
      npc.stateTimer = 6;
    }
  }

  private handleShove(npc: NpcEntity) {
    this.swingPlayerArm();
    this.audio.playImpact(1.25);
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.22);

    const p = this.getPlayerPos();
    const nt = npc.body.translation();
    const dx = nt.x - p.x;
    const dz = nt.z - p.z;
    const len = Math.max(0.001, Math.hypot(dx, dz));
    const nx = dx / len;
    const nz = dz / len;

    // Check if the player punched straight at the target's face/head -> instant lethal face blow!
    let faceHit = false;
    const camDir = _v2.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    this.raycaster.set(this.camera.position, camDir);
    const punchHits = this.raycaster.intersectObjects(npc.rig.hitMeshes, false);
    if (punchHits.length > 0 && punchHits[0].distance < 5.5) {
      const zone = punchHits[0].object.userData?.zone as HitZone | undefined;
      if (zone === 'head') {
        faceHit = true;
        this.carveNpcVoxel(npc, 'head', punchHits[0].point, camDir, 0.13, true, 8, 'head');
        this.spawnGroundSplatter(nt.x, nt.z, 0.55);
      }
    }

    // Real Rapier3D dynamic ragdoll launch!
    this.enterRagdoll(
      npc,
      nx * (faceHit ? 720 : 580),
      faceHit ? 340 : 290,
      nz * (faceHit ? 720 : 580),
      faceHit ? 4.8 : 3.6,
      faceHit ? 'head' : 'torso',
      { x: nx, y: 0, z: nz },
    );
    npc.health = faceHit ? 0 : npc.health - 12;
    npc.disposition = Math.max(-100, npc.disposition - 45);
    this.spawnDustBurst(nt.x, nt.y, nt.z, 9);

    if (Math.random() < (faceHit ? 0.95 : 0.65) && npc.hasHat) {
      this.popNpcHat(npc, nx * 3.5, 4.8, nz * 3.5);
      if (!faceHit) this.speak(npc, pickLine('hat_knocked'), 'hostile', 3.4);
    } else if (!faceHit) {
      this.speak(npc, pickLine('shove'), 'hostile', 3.2);
    }

    this.audio.playScream(faceHit ? 'horror' : 'pain', faceHit ? 0.62 : 0.48);
    if (this.isSelfDefenseAgainst(npc)) {
      this.pushNotif(faceHit ? 'Self-defense · Face Blow KO' : 'Self-defense · No crime', 'clear');
    } else {
      this.adjustHonor(-5, 'Reputation Down · Assault');
      this.alertNearbyNpcs(nt.x, nt.z, 'assault', npc);
    }

    if (npc.health <= 0 && npc.state !== 'dead') {
      this.killNpc(npc, faceHit, { x: nx, y: 0, z: nz });
    }
  }

  private handleRob(npc: NpcEntity) {
    if (!npc.robbable || npc.state === 'dead') {
      this.speak(npc, 'Ain’t got nothin’ left on me!', 'panic');
      return;
    }
    this.swingPlayerArm();
    this.adjustHonor(-12, 'Honor Decreased · Robbery');

    if (npc.profile.bravery > 0.68 && npc.armed && npc.state !== 'surrender' && npc.state !== 'ragdoll') {
      this.speak(npc, pickLine('rob_refuse'), 'hostile');
      npc.state = 'shoot';
      npc.stateTimer = 18;
      this.alertNearbyNpcs(npc.body.translation().x, npc.body.translation().z, 'robbery', npc);
      return;
    }

    const loot = 14 + Math.floor(Math.random() * 28);
    this.money += loot;
    npc.robbable = false;
    npc.state = 'surrender';
    npc.stateTimer = 5.5;
    this.audio.playCoin();
    this.speak(npc, pickLine('rob_surrender'), 'panic', 3.6);
    this.pushNotif(`Looted $${loot} from ${npc.profile.name.split(' ')[0]}`, 'loot');
    this.alertNearbyNpcs(npc.body.translation().x, npc.body.translation().z, 'robbery', npc);
  }

  private throwLasso() {
    const npc = this.currentTarget || this.findBestTarget(19);
    if (!npc || npc.state === 'dead') {
      this.audio.playLasso();
      this.pushNotif('No target in lasso range', 'info');
      return;
    }
    this.audio.playLasso();
    this.lassoTarget = npc;
    this.activeWeapon = 'lasso';
    this.lassoLine.visible = true;
    npc.state = 'lassoed';
    this.activateNpcRagdoll(npc);
    npc.ragdollTimer = 1.6;
    this.speak(npc, pickLine('lasso'), 'panic', 3.5);
    if (this.isSelfDefenseAgainst(npc)) {
      this.pushNotif('Self-defense · Attacker restrained', 'clear');
    } else {
      this.adjustHonor(-6, 'Reputation Down · Grappled Citizen');
      const t = npc.body.translation();
      this.alertNearbyNpcs(t.x, t.z, 'assault', npc);
    }
  }

  private releaseLasso() {
    if (this.lassoTarget) {
      if (this.lassoTarget.state === 'lassoed') {
        this.lassoTarget.state = 'ragdoll';
        this.lassoTarget.ragdollTimer = 1.8;
      }
      this.lassoTarget = null;
    }
    this.lassoLine.visible = false;
  }

  public togglePlayerRagdoll() {
    this.audio.unlock();
    if (!this.started || this.playerDead) return;
    if (this.playerRagdoll) {
      const rest = this.playerRagdoll.restore();
      this.playerRagdoll = null;
      this.playerBody.setEnabled(true);
      this.playerBody.setTranslation({ x: rest.x, y: Math.max(groundHeightAt(rest.x, rest.z) + 1.05, rest.y + 0.35), z: rest.z }, true);
      this.playerBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.prevPlayerVy = 0;
      this.playerWasGrounded = true;
      this.hasPlayerPrevVel = false;
      this.playerImpactAccum = 0;
      this.playerImpactCooldown = 0;
      this.resetPlayerRigPose();
      this.pushNotif('Back on your feet', 'info');
    } else {
      const fwdX = -Math.sin(this.cameraYaw);
      const fwdZ = -Math.cos(this.cameraYaw);
      const launchSpeed = this.activeVehicle ? Math.max(8, Math.abs(this.activeVehicle.speed)) : 6.5;
      if (this.activeVehicle) {
        this.activeVehicle = null;
        this.ridingHorse = false;
        this.playerCollider.setEnabled(true);
        this.playerRig.root.visible = true;
      }
      const curVel = this.playerBody.linvel();
      this.playerBody.setEnabled(false);
      this.hasPlayerPrevVel = false;
      this.playerImpactAccum = 0;
      this.playerImpactCooldown = 0.08;
      this.playerRagdoll = new ArticulatedRagdoll(this.rapierWorld, this.scene, this.playerRig, {
        x: curVel.x * 0.4 + fwdX * launchSpeed,
        y: 4.5,
        z: curVel.z * 0.4 + fwdZ * launchSpeed,
      });
      this.playerRagdoll.applyImpulseToZone('torso', fwdX * 160, 120, fwdZ * 160);
      this.audio.playImpact(0.9);
      this.pushNotif('Ragdoll mode · Press [B] to get up', 'info');
    }
    this.emitHud('');
  }

  private markAggressor(npc: NpcEntity) {
    if (
      (npc.profile.role === 'sheriff' || npc.profile.role === 'deputy') &&
      this.wantedLevel > 0
    ) {
      return;
    }
    npc.attackedPlayer = true;
    npc.aggroTimer = 28;
    this.underAttackTimer = Math.max(this.underAttackTimer, 14);
  }

  private isSelfDefenseAgainst(npc?: NpcEntity | null): boolean {
    if (npc) {
      if (npc.profile.role === 'outlaw') return true;
      if (npc.attackedPlayer && npc.aggroTimer > 0) return true;
      if (
        (npc.state === 'fight' ||
          (npc.state === 'shoot' &&
            npc.profile.role !== 'sheriff' &&
            npc.profile.role !== 'deputy')) &&
        this.wantedLevel === 0
      ) {
        return true;
      }
      return false;
    }
    if (this.underAttackTimer > 0) return true;
    const p = this.getPlayerPos();
    for (const n of this.npcs) {
      if (n.state === 'dead' || n.state === 'flee' || n.state === 'surrender') continue;
      const nt = n.body.translation();
      if (Math.hypot(nt.x - p.x, nt.z - p.z) > 32) continue;
      if (n.attackedPlayer && n.aggroTimer > 0) return true;
      if (n.profile.role === 'outlaw' && (n.state === 'fight' || n.state === 'shoot')) return true;
    }
    return false;
  }

  private activateNpcRagdoll(
    npc: NpcEntity,
    zone: HitZone | 'blast' = 'torso',
    impactDir?: { x: number; y: number; z: number },
  ) {
    if (npc.ragdoll) {
      npc.ragdoll.setHitZone(zone, impactDir);
      npc.hasPrevVel = false;
      npc.impactAccum = 0;
      npc.impactCooldown = Math.max(npc.impactCooldown, 0.08);
      return npc.ragdoll;
    }
    const v = npc.body.linvel();
    npc.collider.setEnabled(false);
    npc.body.setEnabled(false);
    npc.hasPrevVel = false;
    npc.impactAccum = 0;
    npc.impactCooldown = 0.08;
    npc.ragdoll = new ArticulatedRagdoll(
      this.rapierWorld,
      this.scene,
      npc.rig,
      {
        x: v.x * 0.35,
        y: Math.max(0, v.y * 0.2),
        z: v.z * 0.35,
      },
      zone,
      impactDir,
    );
    return npc.ragdoll;
  }

  private enterRagdoll(
    npc: NpcEntity,
    impX: number,
    impY: number,
    impZ: number,
    duration = 3.2,
    zone: HitZone | 'blast' = 'torso',
    impactDir?: { x: number; y: number; z: number },
  ) {
    if (npc.state === 'dead') return;
    npc.prevState = npc.state;
    npc.state = 'ragdoll';
    npc.ragdollTimer = duration;
    const dir = impactDir ?? { x: impX, y: impY, z: impZ };
    const rd = this.activateNpcRagdoll(npc, zone, dir);
    rd.applyImpulseToZone(zone, impX, impY, impZ);
  }

  private popNpcHat(npc: NpcEntity, vx: number, vy: number, vz: number) {
    if (!npc.hasHat) return;
    npc.hasHat = false;
    npc.rig.hat.visible = false;

    const hatMesh = buildHatGroup(npc.rig.hatColor, npc.profile.role === 'sheriff');
    const t = npc.body.translation();
    hatMesh.position.set(t.x, t.y + 0.92, t.z);
    this.scene.add(hatMesh);

    const body = this.rapierWorld.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(t.x, t.y + 0.96, t.z)
        .setLinvel(vx, vy, vz)
        .setAngvel({ x: (Math.random() - 0.5) * 14, y: 6, z: (Math.random() - 0.5) * 14 })
        .setLinearDamping(0.35),
    );
    this.rapierWorld.createCollider(
      RAPIER.ColliderDesc.cylinder(0.08, 0.28).setRestitution(0.35).setFriction(0.6).setMass(0.8),
      body,
    );
    this.props.push({ mesh: hatMesh, body, kind: 'hat', life: 22 });
  }

  private disarmNpc(npc: NpcEntity) {
    if (!npc.armed) return;
    npc.armed = false;
    npc.rig.revolver.visible = false;
    const gun = buildRevolverGroup();
    const t = npc.body.translation();
    this.scene.add(gun);

    const body = this.rapierWorld.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(t.x + 0.35, t.y + 0.35, t.z)
        .setLinvel((Math.random() - 0.5) * 6, 4.5, (Math.random() - 0.5) * 6)
        .setAngvel({ x: 10, y: 8, z: -12 }),
    );
    this.rapierWorld.createCollider(
      RAPIER.ColliderDesc.cuboid(0.06, 0.08, 0.2).setRestitution(0.3).setMass(1.4),
      body,
    );
    this.props.push({ mesh: gun, body, kind: 'gun', life: 26 });
  }

  private killNpc(
    npc: NpcEntity,
    isFaceShot = false,
    impactDir?: { x: number; y: number; z: number },
  ) {
    if (npc.state === 'dead') return;
    npc.state = 'dead';
    npc.health = 0;
    this.activateNpcRagdoll(npc, isFaceShot ? 'head' : 'torso', impactDir);
    if (this.lassoTarget === npc) this.releaseLasso();
    if (this.witnessNpc === npc) {
      this.witnessNpc = null;
      this.witnessProgress = 0;
      this.pushNotif('Witness silenced · Crime prevented', 'clear');
    }
    this.speak(npc, pickLine('dead'), 'panic', 0.8);
    if (npc.profile.role === 'outlaw') {
      this.money += 18;
      this.adjustHonor(10, isFaceShot ? 'Face Shot · Hostile Down (+$18)' : 'Reputation Up · Hostile Eliminated (+$18)');
    } else if (this.isSelfDefenseAgainst(npc)) {
      this.adjustHonor(6, isFaceShot ? 'Self-defense · Face Shot Kill' : 'Self-defense · Attacker Down');
    } else {
      this.adjustHonor(-18, isFaceShot ? 'Reputation Down · Lethal Face Shot' : 'Reputation Down · Murder');
    }
    this.audio.playScream('horror', isFaceShot ? 0.72 : 0.56);
  }

  private adjustHonor(delta: number, message: string) {
    this.honor = Math.max(-100, Math.min(100, this.honor + delta));
    this.audio.playHonor(delta > 0);
    this.pushNotif(message, delta > 0 ? 'honor_up' : 'honor_down');
  }

  private alertNearbyNpcs(
    x: number,
    z: number,
    crime: 'assault' | 'robbery' | 'gunshot' | 'explosion',
    victim?: NpcEntity,
  ) {
    if (victim && (crime === 'assault' || crime === 'gunshot') && this.isSelfDefenseAgainst(victim)) {
      return;
    }
    const p = this.getPlayerPos();
    let bestWitness: NpcEntity | null = null;
    let bestWitnessDist = Infinity;

    for (const npc of this.npcs) {
      if (npc === victim || npc.state === 'dead' || npc.state === 'ragdoll' || npc.state === 'lassoed') continue;
      const t = npc.body.translation();
      const d = Math.hypot(t.x - x, t.z - z);
      if (d > 34) continue;

      if (npc.profile.role === 'sheriff' || npc.profile.role === 'deputy') {
        if (d < 28) {
          npc.state = 'shoot';
          npc.stateTimer = 22;
          this.speak(npc, pickLine('shoot_law'), 'hostile');
          this.escalateWanted(crime === 'explosion' ? 2 : 1);
        }
      } else if (npc.profile.role === 'outlaw' && (crime === 'gunshot' || crime === 'explosion')) {
        npc.state = 'shoot';
        npc.stateTimer = 20;
        this.markAggressor(npc);
        this.speak(npc, pickLine('shoot_outlaw'), 'hostile');
      } else if (npc.profile.role === 'brawler' && crime === 'assault' && d < 16) {
        npc.state = 'fight';
        npc.stateTimer = 15;
        this.speak(npc, pickLine('fight'), 'hostile');
      } else if (npc.profile.role === 'townsfolk' || npc.profile.role === 'barkeep' || npc.profile.role === 'drifter') {
        if (!this.witnessNpc && !npc.witnessReported && d < bestWitnessDist && Math.hypot(t.x - p.x, t.z - p.z) < 28) {
          bestWitness = npc;
          bestWitnessDist = d;
        } else if (npc.state !== 'witness') {
          npc.state = 'flee';
          npc.stateTimer = 8;
          this.speak(npc, crime === 'explosion' ? pickLine('explosion') : pickLine('flee'), 'panic', 3.0);
        }
      }
    }

    if (bestWitness && !this.witnessNpc && this.wantedLevel < 5) {
      bestWitness.state = 'witness';
      bestWitness.stateTimer = 11;
      bestWitness.witnessReported = true;
      this.witnessNpc = bestWitness;
      this.witnessProgress = 0;
      this.speak(bestWitness, pickLine('witness'), 'witness', 4.0);
      this.pushNotif('Witness spotted your crime — stop them!', 'witness');
    }
  }

  private escalateWanted(levels = 1) {
    const prev = this.wantedLevel;
    this.wantedLevel = Math.min(5, this.wantedLevel + levels);
    this.bounty += levels * 45;
    this.wantedCooldown = 28;
    if (this.wantedLevel > prev) {
      this.audio.playWantedSting();
      this.pushNotif(`Wanted · Bounty $${this.bounty}`, 'bounty');
    }
  }

  private spawnShellCasing(kind: FirearmWeapon, asMag = false) {
    let slot: ShellCasingItem | null = null;
    for (let i = 0; i < this.casingPool.length; i++) {
      const c = this.casingPool[i];
      if (!c.active) {
        slot = c;
        break;
      }
      if (!slot || c.life < slot.life) slot = c;
    }
    if (!slot) return;

    const mat = slot.mesh.material as THREE.MeshStandardMaterial;
    const isShell = !asMag && kind === 'shotgun';
    if (asMag) {
      mat.color.setHex(kind === 'repeater' ? 0x4b4a42 : kind === 'deagle' ? 0xd9a441 : 0x262a30);
      mat.metalness = 0.55;
      mat.roughness = 0.45;
      slot.mesh.scale.set(kind === 'repeater' ? 2.6 : 2.1, kind === 'repeater' ? 3.8 : 2.8, 3.0);
    } else if (isShell) {
      mat.color.setHex(0xb91c1c);
      mat.metalness = 0.15;
      mat.roughness = 0.42;
      slot.mesh.scale.set(1.65, 1.85, 1.65);
    } else if (kind === 'deagle') {
      mat.color.setHex(0xf3c65d);
      mat.metalness = 0.94;
      mat.roughness = 0.2;
      slot.mesh.scale.set(1.25, 1.4, 1.25);
    } else if (kind === 'repeater') {
      mat.color.setHex(0xe5b954);
      mat.metalness = 0.92;
      mat.roughness = 0.22;
      slot.mesh.scale.set(0.95, 1.45, 0.95);
    } else {
      mat.color.setHex(0xd9a841);
      mat.metalness = 0.92;
      mat.roughness = 0.22;
      slot.mesh.scale.set(0.95, 1.0, 0.95);
    }

    // Eject cleanly from the player's right weapon receiver in world space!
    const origin = new THREE.Vector3();
    this.playerRig.rightElbowPivot.getWorldPosition(origin);
    const rightVec = new THREE.Vector3(Math.cos(this.playerYaw), 0, -Math.sin(this.playerYaw));
    const fwdVec = new THREE.Vector3(Math.sin(this.playerYaw), 0, Math.cos(this.playerYaw));

    slot.active = true;
    slot.isMag = asMag;
    slot.isShell = isShell;
    slot.bounces = 0;
    slot.maxLife = asMag ? 6.5 : 4.2;
    slot.life = slot.maxLife;
    slot.mesh.visible = true;
    slot.mesh.position.copy(origin).addScaledVector(fwdVec, asMag ? 0.24 : 0.18).addScaledVector(rightVec, asMag ? -0.02 : 0.08);
    slot.mesh.position.y += asMag ? -0.08 : 0.08;

    if (asMag) {
      slot.vel.set(
        rightVec.x * (0.4 + Math.random() * 0.4) - fwdVec.x * 0.3,
        -0.8,
        rightVec.z * (0.4 + Math.random() * 0.4) - fwdVec.z * 0.3,
      );
      slot.rotVel.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 9);
    } else {
      const ejectSpd = kind === 'deagle' ? 3.8 : kind === 'repeater' ? 4.2 : kind === 'shotgun' ? 2.9 : 3.2;
      slot.vel.set(
        rightVec.x * (ejectSpd + Math.random() * 1.1) - fwdVec.x * (0.6 + Math.random() * 0.7),
        2.6 + Math.random() * 1.5,
        rightVec.z * (ejectSpd + Math.random() * 1.1) - fwdVec.z * (0.6 + Math.random() * 0.7),
      );
      slot.rotVel.set(
        18 + Math.random() * 16,
        (Math.random() - 0.5) * 20,
        14 + Math.random() * 18,
      );
    }
  }

  private fireGun(kind: FirearmWeapon) {
    if (this.reloading || this.fireCooldown > 0 || this.playerDead) return;
    if (this.weaponAmmo[kind] <= 0) {
      this.startReload();
      return;
    }

    this.weaponAmmo[kind]--;
    this.ammo = this.weaponAmmo[kind];
    this.maxAmmo = this.weaponMaxAmmo[kind];

    // Position 3D starburst muzzle flash precisely at active barrel tip!
    if (kind === 'shotgun') {
      this.fireCooldown = 0.52;
      this.audio.playShotgun();
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.62);
      this.muzzleFlashTimer = 0.085;
      this.recoilVel += 9.5;
      this.recoilPitch += 0.34;
      this.camRecoilPitch += 0.052;
      this.camRecoilYaw += (Math.random() - 0.5) * 0.025;
      this.fovPunch = Math.min(7.5, this.fovPunch + 5.2);
      this.pumpAnimTimer = 0.44;
      this.pumpShellEjected = false;
      this.playerRig.muzzleFlash.position.set(0, -1.02, 0.18);
      this.playerRig.muzzleFlash.scale.setScalar(1.55);
    } else if (kind === 'deagle') {
      this.fireCooldown = 0.17;
      this.audio.playDeagle();
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.46);
      this.muzzleFlashTimer = 0.068;
      this.recoilVel += 7.8;
      this.recoilPitch += 0.31;
      this.camRecoilPitch += 0.044;
      this.camRecoilYaw += (Math.random() - 0.5) * 0.02;
      this.fovPunch = Math.min(7.0, this.fovPunch + 3.8);
      this.slideKick = 1.0;
      this.spawnShellCasing('deagle');
      this.playerRig.muzzleFlash.position.set(0, -0.58, 0.136);
      this.playerRig.muzzleFlash.scale.setScalar(1.38);
    } else if (kind === 'repeater') {
      // Crisp rapid semi-automatic carbine!
      this.fireCooldown = 0.092;
      this.audio.playRepeater();
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.18);
      this.muzzleFlashTimer = 0.042;
      this.recoilVel += 4.2;
      this.recoilPitch += 0.15;
      this.camRecoilPitch += 0.019;
      this.camRecoilYaw += (Math.random() - 0.5) * 0.012;
      this.fovPunch = Math.min(5.5, this.fovPunch + 2.0);
      this.slideKick = 1.0;
      this.spawnShellCasing('repeater');
      this.playerRig.muzzleFlash.position.set(0, -1.06, 0.164);
      this.playerRig.muzzleFlash.scale.setScalar(1.12);
    } else {
      // Glock 19 rapid semi-automatic 9mm pistol!
      this.fireCooldown = 0.105;
      this.audio.playGunshot(false);
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.21);
      this.muzzleFlashTimer = 0.048;
      this.recoilVel += 4.8;
      this.recoilPitch += 0.19;
      this.camRecoilPitch += 0.022;
      this.camRecoilYaw += (Math.random() - 0.5) * 0.013;
      this.fovPunch = Math.min(5.5, this.fovPunch + 2.2);
      this.slideKick = 1.0;
      this.spawnShellCasing('revolver');
      this.playerRig.muzzleFlash.position.set(0, -0.50, 0.118);
      this.playerRig.muzzleFlash.scale.setScalar(0.95);
    }

    this.recoilYaw += (Math.random() - 0.5) * 0.07;
    this.playerRig.muzzleFlash.rotation.set(Math.PI / 2, Math.random() * Math.PI * 2, 0);
    this.playerRig.muzzleFlash.visible = true;
    this.gunSmokeTimer = 0.09;
    this.swingPlayerArm(true);

    // Snap player torso toward camera aim instantly on every shot
    this.playerYaw = this.lerpAngle(this.playerYaw, this.cameraYaw + Math.PI, 0.72);

    const p = this.getPlayerPos();
    const aimOrigin = _v1.copy(this.camera.position);
    const baseDir = _v2.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();

    this.muzzleLight.position.set(p.x, p.y + 1.1, p.z).addScaledVector(baseDir, 1.25);
    this.muzzleLight.intensity = kind === 'shotgun' ? 28 : kind === 'deagle' ? 22 : 14;

    // Subtle puff of gunsmoke out the barrel!
    const smokePos = new THREE.Vector3();
    this.playerRig.muzzleFlash.getWorldPosition(smokePos);
    this.spawnPooledParticle(
      smokePos.x,
      smokePos.y,
      smokePos.z,
      baseDir.x * 1.4 + (Math.random() - 0.5) * 0.6,
      0.7 + Math.random() * 0.6,
      baseDir.z * 1.4 + (Math.random() - 0.5) * 0.6,
      0xd8d8df,
      kind === 'shotgun' ? 0.16 : 0.09,
      0.42,
      0.34,
      -0.4,
      2.4,
    );

    const pellets = kind === 'shotgun' ? 8 : 1;
    const spread = kind === 'shotgun' ? 0.085 : kind === 'deagle' ? 0.005 : kind === 'repeater' ? 0.004 : 0.007;
    const range = kind === 'shotgun' ? 36 : kind === 'repeater' ? 175 : kind === 'deagle' ? 145 : 125;
    const propForce = kind === 'shotgun' ? 260 : kind === 'deagle' ? 245 : kind === 'repeater' ? 190 : 155;
    const hitNpcDmgScale = kind === 'shotgun' ? 0.55 : kind === 'deagle' ? 1.65 : kind === 'repeater' ? 1.12 : 0.95;
    const knockScale = kind === 'shotgun' ? 0.52 : kind === 'deagle' ? 1.48 : kind === 'repeater' ? 1.08 : 0.95;

    for (let i = 0; i < pellets; i++) {
      const dir = _v4.copy(baseDir);
      if (spread > 0) {
        dir.x += (Math.random() - 0.5) * spread * 2;
        dir.y += (Math.random() - 0.5) * spread * 1.7;
        dir.z += (Math.random() - 0.5) * spread * 2;
        dir.normalize();
      }

      this.raycaster.set(aimOrigin, dir);
      const hits = this.raycaster.intersectObjects(this.hitMeshes, false);

      const endPoint = _v3.copy(aimOrigin).addScaledVector(dir, range);
      if (hits.length > 0) {
        const hit = hits[0];
        endPoint.copy(hit.point);
        const obj = hit.object;

        const vehRef = obj.userData?.vehicleRef as PhysicsVehicle | undefined;
        if (vehRef) {
          vehRef.body.wakeUp();
          vehRef.body.applyImpulseAtPoint(
            { x: dir.x * propForce * 1.4, y: dir.y * propForce + 40, z: dir.z * propForce * 1.4 },
            { x: hit.point.x, y: hit.point.y, z: hit.point.z },
            true,
          );
          this.applyVehicleDamage(
            vehRef,
            kind === 'shotgun' ? 9 : kind === 'deagle' ? 8 : kind === 'repeater' ? 5 : 4,
            hit.point.x,
            hit.point.y,
            hit.point.z,
            0.35,
          );
          this.hitMarker = 1.0;
        }

        const propRef = obj.userData?.propRef as DynamicProp | undefined;
        if (propRef) {
          propRef.body.wakeUp();
          propRef.body.applyImpulseAtPoint(
            { x: dir.x * propForce, y: dir.y * propForce + 55, z: dir.z * propForce },
            { x: hit.point.x, y: hit.point.y, z: hit.point.z },
            true,
          );
          this.spawnDustBurst(hit.point.x, hit.point.y, hit.point.z, kind === 'shotgun' ? 3 : 5);
          this.hitMarker = 1.0;
        }

        const npcId = obj.userData?.npcId as number | undefined;
        const zone = obj.userData?.zone as HitZone | undefined;
        const voxelKey = obj.userData?.voxelKey as Exclude<keyof NpcVoxelSet, 'all'> | undefined;
        if (npcId && zone) {
          const npc = this.npcs.find((n) => n.id === npcId);
          if (npc) {
            this.handleNpcShot(
              npc,
              zone,
              dir,
              hit.point,
              hitNpcDmgScale,
              knockScale,
              kind === 'shotgun',
              kind === 'repeater' || kind === 'deagle',
              voxelKey,
            );
          }
        }
      }

      const tGeo = new THREE.BufferGeometry().setFromPoints([
        smokePos.clone(),
        endPoint.clone(),
      ]);
      const tMat = new THREE.LineBasicMaterial({
        color: kind === 'shotgun' ? 0xffbb55 : kind === 'deagle' ? 0xffe49e : kind === 'repeater' ? 0xfff0b8 : 0xffdf99,
        transparent: true,
        opacity: kind === 'shotgun' ? 0.72 : kind === 'deagle' ? 0.96 : 0.9,
      });
      const line = new THREE.Line(tGeo, tMat);
      this.scene.add(line);
      this.tracers.push({ line, life: kind === 'shotgun' ? 0.065 : kind === 'deagle' ? 0.1 : 0.082 });
    }

    if (!this.isSelfDefenseAgainst(null)) {
      this.alertNearbyNpcs(p.x, p.z, 'gunshot');
    }
    if (this.weaponAmmo[kind] === 0) this.startReload();
  }

  private spawnColoredVoxel(
    x: number,
    y: number,
    z: number,
    dir: THREE.Vector3,
    colorHex: number,
    isBlood: boolean,
    size: number,
    isWood = false,
  ) {
    let slot: VoxelGoreItem | null = null;
    for (let j = 0; j < this.voxelPool.length; j++) {
      const v = this.voxelPool[j];
      if (!v.active) {
        slot = v;
        break;
      }
      if (!slot || v.life < slot.life) slot = v;
    }
    if (!slot) return;

    const mat = slot.mesh.material as THREE.MeshStandardMaterial;
    mat.color.setHex(colorHex);
    mat.roughness = isWood ? 0.85 : isBlood ? 0.45 : 0.68;

    slot.active = true;
    slot.isBlood = isBlood;
    slot.bounces = 0;
    slot.size = size;
    slot.maxLife = isWood ? 2.2 + Math.random() * 1.4 : 4.6 + Math.random() * 2.8;
    slot.life = slot.maxLife;
    slot.mesh.visible = true;
    slot.mesh.position.set(x, y, z);
    slot.mesh.scale.set(
      isWood ? size * 2.1 : size,
      size,
      size,
    );
    slot.vel.set(
      dir.x * (2.2 + Math.random() * 4.4) + (Math.random() - 0.5) * 4.8,
      1.8 + Math.random() * 4.6,
      dir.z * (2.2 + Math.random() * 4.4) + (Math.random() - 0.5) * 4.8,
    );
    slot.rotVel.set(
      (Math.random() - 0.5) * 14,
      (Math.random() - 0.5) * 14,
      (Math.random() - 0.5) * 14,
    );
  }

  private carveNpcVoxel(
    npc: NpcEntity,
    zone: HitZone,
    hitPoint: THREE.Vector3,
    dir: THREE.Vector3,
    radius: number,
    breakBone: boolean,
    maxCarve: number,
    voxelKey?: Exclude<keyof NpcVoxelSet, 'all'>,
  ) {
    const vset = npc.rig.voxelSet;
    if (!vset) return;

    const part: VoxelBodyPart = voxelKey
      ? vset[voxelKey]
      : zone === 'head'
        ? vset.head
        : zone === 'arm'
          ? vset.rightArm
          : zone === 'leg'
            ? vset.rightLeg
            : vset.torso;

    const carved = part.carveAtWorldPoint(
      hitPoint,
      radius,
      breakBone,
      maxCarve,
      (worldPos, colorHex, layer: VoxelLayer) => {
        const size = layer === 2 ? 0.056 : 0.064 + Math.random() * 0.018;
        this.spawnColoredVoxel(
          worldPos.x,
          worldPos.y,
          worldPos.z,
          dir,
          colorHex,
          layer === 1,
          size,
        );
      },
    );

    // Extra wet blue droplet cubes spray out from every carved wound + real Box3D.wasm wall-sticking spray!
    const droplets = Math.min(4, Math.max(1, Math.ceil(carved * 0.45)));
    for (let i = 0; i < droplets; i++) {
      this.spawnColoredVoxel(
        hitPoint.x,
        hitPoint.y,
        hitPoint.z,
        dir,
        pickBlueBloodColor(),
        true,
        0.042 + Math.random() * 0.025,
      );
    }
    if (this.bloodSystem && carved > 0) {
      this.bloodSystem.spawnBloodSpray(
        hitPoint,
        dir,
        zone === 'head' ? 9 : 6,
        zone === 'head' ? 10.2 : 8.4,
        0.55,
      );
    }

    // Any real face/head voxel damage is IMMEDIATELY lethal!
    if ((zone === 'head' || voxelKey === 'head') && carved > 0 && npc.state !== 'dead') {
      npc.health = 0;
      this.killNpc(npc, true, { x: dir.x, y: dir.y, z: dir.z });
      this.spawnGroundSplatter(hitPoint.x, hitPoint.z, 0.72);
    }
  }

  private spawnVoxelBurst(
    x: number,
    y: number,
    z: number,
    dir: THREE.Vector3,
    count: number,
    mode: 'gore' | 'wood' = 'gore',
  ) {
    for (let i = 0; i < count; i++) {
      const r = Math.random();
      const isWood = mode === 'wood';
      const isBone = !isWood && r > 0.84;
      const isFlesh = !isWood && !isBone && r > 0.45;
      const colorHex = isWood ? 0x8f5b2e : isBone ? 0xe8e0cb : isFlesh ? 0x0b3a7a : pickBlueBloodColor();
      const size = isWood
        ? 0.065 + Math.random() * 0.07
        : isBone
          ? 0.05 + Math.random() * 0.045
          : isFlesh
            ? 0.075 + Math.random() * 0.06
            : 0.05 + Math.random() * 0.045;
      this.spawnColoredVoxel(x, y, z, dir, colorHex, !isWood && !isBone, size, isWood);
    }
  }

  private spawnGroundSplatter(x: number, z: number, radius = 0.45) {
    let slot: GroundSplatterItem | null = null;
    for (let i = 0; i < this.splatterPool.length; i++) {
      const s = this.splatterPool[i];
      if (!s.active) {
        slot = s;
        break;
      }
      if (!slot || s.life < slot.life) slot = s;
    }
    if (!slot) return;
    slot.active = true;
    slot.life = 28;
    slot.mesh.visible = true;
    const gy = groundHeightAt(x, z);
    slot.mesh.position.set(x, gy + 0.02, z);
    slot.mesh.rotation.set(0, Math.random() * Math.PI * 2, 0);
    slot.mesh.scale.set(radius * (0.8 + Math.random() * 0.5), 1, radius * (0.8 + Math.random() * 0.5));
  }

  private handleNpcShot(
    npc: NpcEntity,
    zone: HitZone,
    dir: THREE.Vector3,
    point: THREE.Vector3,
    dmgScale = 1,
    knockScale = 1,
    isShotgun = false,
    isRepeater = false,
    voxelKey?: Exclude<keyof NpcVoxelSet, 'all'>,
  ) {
    this.hitMarker = 1.0;
    npc.lastHitTime = this.elapsed;
    this.spawnDustBurst(point.x, point.y, point.z, isShotgun ? 3 : 6, 0x0ea5e9);
    // Real volumetric 3D crater carving into NPC voxel layers (skin/cloth -> meat/brain -> bone/skull)!
    const carveRadius = isShotgun ? 0.15 : isRepeater ? 0.135 : 0.115;
    const breakBone = isShotgun || isRepeater || zone === 'head';
    const maxCarve = isShotgun ? 9 : isRepeater ? 14 : 10;
    this.carveNpcVoxel(npc, zone, point, dir, carveRadius, breakBone, maxCarve, voxelKey);

    const isDead = npc.state === 'dead';
    if (isDead) {
      const rd = this.activateNpcRagdoll(npc, zone, dir);
      rd.applyImpulseToZone(zone, dir.x * 290 * knockScale, 120 * knockScale, dir.z * 290 * knockScale);
      if (isShotgun && Math.random() < 0.35) this.spawnGroundSplatter(point.x, point.z, 0.6);
      return;
    }

    npc.disposition = -100;
    const isFaceShot = zone === 'head' || voxelKey === 'head';

    if (isFaceShot) {
      // ANY damage to their face/head is an instant kill — even a single graze or pellet!
      this.popNpcHat(npc, dir.x * 8 + (Math.random() - 0.5) * 3, 6.8, dir.z * 8 + (Math.random() - 0.5) * 3);
      npc.health = 0;
      this.hitMarker = 1.25;
      this.enterRagdoll(npc, dir.x * 760 * knockScale, 280 * knockScale, dir.z * 760 * knockScale, 5.5, 'head', dir);
      this.spawnGroundSplatter(point.x, point.z, isShotgun ? 0.92 : 0.72);
      this.killNpc(npc, true, { x: dir.x, y: dir.y, z: dir.z });
      return;
    } else if (zone === 'arm') {
      npc.health -= Math.round(28 * dmgScale);
      this.disarmNpc(npc);
      this.audio.playScream('pain', 0.5);
      this.speak(npc, pickLine('shoot_arm'), 'panic', 3.4);
      this.enterRagdoll(npc, dir.x * 360 * knockScale, 140 * knockScale, dir.z * 360 * knockScale, 2.4, 'arm', dir);
    } else if (zone === 'leg') {
      npc.health -= Math.round(26 * dmgScale);
      npc.limping = true;
      this.audio.playScream('pain', 0.5);
      this.speak(npc, pickLine('shoot_leg'), 'panic', 3.4);
      this.enterRagdoll(npc, dir.x * 320 * knockScale, 110 * knockScale, dir.z * 320 * knockScale, 2.6, 'leg', dir);
    } else {
      npc.health -= Math.round(48 * dmgScale);
      this.audio.playScream('pain', 0.45);
      this.enterRagdoll(npc, dir.x * 540 * knockScale, 210 * knockScale, dir.z * 540 * knockScale, 3.2, 'torso', dir);
      this.speak(npc, pickLine('shove'), 'hostile', 2.8);
    }

    if (npc.health <= 0 && npc.state !== 'dead') {
      this.killNpc(npc, false, { x: dir.x, y: dir.y, z: dir.z });
      this.spawnGroundSplatter(point.x, point.z, isShotgun ? 0.95 : 0.65);
    } else if (!this.isSelfDefenseAgainst(npc)) {
      this.alertNearbyNpcs(point.x, point.z, 'gunshot', npc);
    }
  }

  private startReload() {
    const k = this.activeWeapon;
    if (k !== 'revolver' && k !== 'deagle' && k !== 'shotgun' && k !== 'repeater') return;
    if (this.reloading || this.weaponAmmo[k] >= this.weaponMaxAmmo[k]) return;
    this.reloading = true;
    this.reloadDuration = k === 'shotgun' ? 1.38 : k === 'repeater' ? 1.24 : k === 'deagle' ? 1.15 : 1.02;
    this.reloadTimer = this.reloadDuration;
    this.reloadMagDropped = false;
    this.reloadRackPlayed = false;
    this.audio.playReload();
  }

  private applyVehicleDamage(
    veh: PhysicsVehicle,
    amount: number,
    hx: number,
    hy: number,
    hz: number,
    sparkScale = 1,
  ) {
    veh.damage = Math.min(100, veh.damage + amount);
    // Orange/yellow metal sparks bursting off crash point
    const count = Math.min(12, Math.max(3, Math.round(6 * sparkScale)));
    for (let i = 0; i < count; i++) {
      this.spawnPooledParticle(
        hx,
        hy,
        hz,
        (Math.random() - 0.5) * 10 * sparkScale,
        2 + Math.random() * 6 * sparkScale,
        (Math.random() - 0.5) * 10 * sparkScale,
        0.09 + Math.random() * 0.08,
        Math.random() < 0.5 ? 0xffaa22 : 0xfff0aa,
        0.95,
        0.22 + Math.random() * 0.2,
        14,
        -0.4,
      );
    }

    if (veh.sedanRig) {
      const dmgNorm = veh.damage / 100;
      const base = new THREE.Color(veh.sedanRig.baseColorHex);
      const scorched = new THREE.Color(0x1f1e1d);
      base.lerp(scorched, dmgNorm * 0.72);
      veh.sedanRig.paintMat.color.copy(base);
      // Subtle visual crumple on hood/chassis & cabin tilt
      veh.sedanRig.lowerMesh.scale.set(1 + dmgNorm * 0.04, 1 - dmgNorm * 0.08, 1 - dmgNorm * 0.14);
      veh.sedanRig.cabinMesh.scale.set(1, 1 - dmgNorm * 0.16, 1 - dmgNorm * 0.09);
      veh.sedanRig.windowsMesh.scale.set(1, 1 - dmgNorm * 0.18, 1 - dmgNorm * 0.1);
      veh.sedanRig.bodyGroup.rotation.z = (Math.sin(veh.id * 4.3) * 0.11) * dmgNorm;
    }
  }

  private triggerExplosion(x: number, y: number, z: number) {
    this.audio.playExplosion();
    this.shakeIntensity = 0.85;
    this.muzzleLight.position.set(x, y + 1.5, z);
    this.muzzleLight.intensity = 28;
    this.muzzleFlashTimer = 0.22;

    // Pooled fireball & smoke plumes (zero geometry/material allocation!)
    for (let i = 0; i < 28; i++) {
      const isFire = i < 14;
      const radius = isFire ? 0.55 + Math.random() * 0.65 : 0.75 + Math.random() * 0.75;
      const color = isFire ? (i % 2 === 0 ? 0xff7711 : 0xffdf66) : 0x3a322c;
      const life = isFire ? 0.55 + Math.random() * 0.4 : 1.1 + Math.random() * 0.75;
      this.spawnPooledParticle(
        x,
        y + 0.5,
        z,
        (Math.random() - 0.5) * 16,
        4 + Math.random() * 14,
        (Math.random() - 0.5) * 16,
        radius,
        color,
        isFire ? 0.92 : 0.65,
        life,
        isFire ? 3 : -1.5,
        isFire ? 1.8 : 2.6,
      );
    }

    const blastRadius = 15;

    // Launch all dynamic props with Rapier3D shockwave!
    for (const prop of this.props) {
      const t = prop.body.translation();
      const dx = t.x - x;
      const dy = t.y - y;
      const dz = t.z - z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < blastRadius && dist > 0.01) {
        const power = (1 - dist / blastRadius) * 650;
        prop.body.wakeUp();
        prop.body.applyImpulse(
          { x: (dx / dist) * power, y: power * 0.85 + 220, z: (dz / dist) * power },
          true,
        );
      }
    }

    // Launch all NPCs inside blast radius into full articulated Rapier3D ragdoll!
    for (const npc of this.npcs) {
      const t = npc.ragdoll ? npc.ragdoll.getTorsoPosition(_v1) : npc.body.translation();
      const dx = t.x - x;
      const dz = t.z - z;
      const dist = Math.hypot(dx, dz);
      if (dist < blastRadius) {
        const len = Math.max(0.01, dist);
        const falloff = 1 - dist / blastRadius;
        const imp = falloff * 1450;
        this.popNpcHat(npc, (dx / len) * 10, 9, (dz / len) * 10);
        const blastDir = _v2.set(dx / len, 0.5, dz / len);
        const blastPt = _v3.set(x + (dx / len) * Math.max(0, len - 0.15), t.y + 0.25, z + (dz / len) * Math.max(0, len - 0.15));
        this.carveNpcVoxel(npc, 'torso', blastPt, blastDir, 0.24, true, 14, 'torso');
        this.carveNpcVoxel(npc, 'head', _v4.set(blastPt.x, t.y + 0.78, blastPt.z), blastDir, 0.22, true, 8, 'head');
        this.carveNpcVoxel(npc, 'leg', _v4.set(blastPt.x, t.y - 0.22, blastPt.z), blastDir, 0.20, true, 6, Math.random() < 0.5 ? 'leftLeg' : 'rightLeg');
        this.spawnGroundSplatter(t.x, t.z, 0.9);
        this.audio.playScream('horror', 0.65);
        if (npc.state === 'dead' && npc.ragdoll) {
          npc.ragdoll.applyImpulseToZone('blast', (dx / len) * imp, imp * 0.8 + 380, (dz / len) * imp);
        } else {
          this.enterRagdoll(npc, (dx / len) * imp, imp * 0.8 + 420, (dz / len) * imp, 5.2, 'blast');
        }
        npc.health -= Math.round(falloff * 165);
        if (npc.health <= 0 && npc.state !== 'dead') {
          this.killNpc(npc);
        }
      }
    }

    // Knock player slightly if too close
    const pp = this.getPlayerPos();
    const pd = Math.hypot(pp.x - x, pp.z - z);
    if (pd < 11) {
      const dmg = Math.round((1 - pd / 11) * 45);
      this.damagePlayer(dmg);
    }

    this.alertNearbyNpcs(x, z, 'explosion');
  }

  private resetPlayerRigPose() {
    this.playerRig.root.quaternion.identity();
    this.playerRig.root.rotation.set(0, this.playerYaw, 0);
    this.playerRig.bodyPivot.position.set(0, 0.92, 0);
    this.playerRig.bodyPivot.rotation.set(0, 0, 0);
    this.playerRig.headPivot.rotation.set(0, 0, 0);
    this.playerRig.leftArmPivot.rotation.set(0, 0, 0);
    this.playerRig.rightArmPivot.rotation.set(0, 0, 0);
    this.playerRig.leftElbowPivot.rotation.set(0, 0, 0);
    this.playerRig.rightElbowPivot.rotation.set(0, 0, 0);
    this.playerRig.leftLegPivot.rotation.set(0, 0, 0);
    this.playerRig.rightLegPivot.rotation.set(0, 0, 0);
    this.playerRig.leftKneePivot.rotation.set(0, 0, 0);
    this.playerRig.rightKneePivot.rotation.set(0, 0, 0);
    this.playerRig.contactShadow.visible = true;
  }

  public respawnNow() {
    if (!this.playerDead) return;
    this.playerDead = false;
    this.deathFade = 0;
    this.health = this.maxHealth;
    this.stamina = 100;
    this.deadEye = 100;
    this.wantedLevel = Math.max(0, this.wantedLevel - 1);
    if (this.playerRagdoll) {
      this.playerRagdoll.restore();
      this.playerRagdoll = null;
    }
    this.activeVehicle = null;
    this.ridingHorse = false;
    this.playerBody.setEnabled(true);
    this.playerCollider.setEnabled(true);
    this.playerRig.root.visible = true;
    this.playerYaw = Math.PI;
    this.cameraYaw = Math.PI;
    this.cameraPitch = 0.24;
    this.resetPlayerRigPose();
    const spawnY = groundHeightAt(0, 18);
    this.playerBody.setTranslation({ x: 0, y: spawnY + 1.1, z: 18 }, true);
    this.playerBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.playerRig.root.position.set(0, spawnY, 18);
    this.prevPlayerVy = 0;
    this.playerWasGrounded = true;
    this.hasPlayerPrevVel = false;
    this.playerImpactAccum = 0;
    this.playerImpactCooldown = 0;
    this.underAttackTimer = 0;
    this.pushNotif('Recovered at Red Mesa', 'info');
    this.emitHud('');
  }

  private damagePlayer(amount: number) {
    if (this.playerDead || amount <= 0) return;
    this.health = Math.max(0, this.health - amount);
    this.damageFlash = 1.0;
    this.flinchTimer = 0.28;
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.35);
    if (this.health <= 0) {
      this.playerDead = true;
      this.playerRespawnTimer = 5.2;
      this.deathFade = 0;
      this.deathOrbitAngle = this.cameraYaw;
      this.deadEyeActive = false;
      this.releaseLasso();
      this.audio.playImpact(1.4);
      this.audio.playScream('horror', 0.85);

      // Eject out of any vehicle straight into limp GTA 4 ragdoll!
      let initVx = 0;
      let initVy = 2.6;
      let initVz = 0;
      if (this.activeVehicle) {
        const v = this.activeVehicle;
        const vt = v.body.translation();
        const lv = v.body.linvel();
        const vr = v.body.rotation();
        const side = _v1.set(1, 0, 0).applyQuaternion(_quat.set(vr.x, vr.y, vr.z, vr.w)).normalize();
        const ex = vt.x + side.x * (v.halfW + 0.9);
        const ez = vt.z + side.z * (v.halfW + 0.9);
        initVx = lv.x * 0.85 + side.x * 4;
        initVy = Math.max(3.2, lv.y + 3.2);
        initVz = lv.z * 0.85 + side.z * 4;
        this.activeVehicle = null;
        this.ridingHorse = false;
        this.playerCollider.setEnabled(true);
        this.playerRig.root.visible = true;
        this.playerBody.setTranslation({ x: ex, y: Math.max(groundHeightAt(ex, ez) + 1.05, vt.y + 0.5), z: ez }, true);
      } else {
        const cv = this.playerBody.linvel();
        const backX = Math.sin(this.cameraYaw);
        const backZ = Math.cos(this.cameraYaw);
        initVx = cv.x * 0.65 + backX * 2.8;
        initVy = Math.max(2.2, cv.y + 1.8);
        initVz = cv.z * 0.65 + backZ * 2.8;
      }

      if (!this.playerRagdoll) {
        this.playerBody.setEnabled(false);
        this.hasPlayerPrevVel = false;
        this.playerImpactAccum = 0;
        this.playerRagdoll = new ArticulatedRagdoll(this.rapierWorld, this.scene, this.playerRig, {
          x: initVx,
          y: initVy,
          z: initVz,
        });
        this.playerRagdoll.applyImpulseToZone('torso', initVx * 18, 95, initVz * 18);
      }
      this.emitHud('');
    }
  }

  private spawnPooledParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    radius: number,
    color: number,
    baseOpacity: number,
    life: number,
    gravity: number,
    grow: number,
  ) {
    let slot: ParticleItem | null = null;
    for (let i = 0; i < this.particlePool.length; i++) {
      const p = this.particlePool[i];
      if (!p.active) {
        slot = p;
        break;
      }
      if (!slot || p.life < slot.life) slot = p;
    }
    if (!slot) return;
    slot.active = true;
    slot.mesh.visible = true;
    slot.mesh.position.set(x, y, z);
    slot.mesh.scale.setScalar(radius);
    const mat = slot.mesh.material as THREE.MeshBasicMaterial;
    mat.color.setHex(color);
    mat.opacity = baseOpacity;
    slot.vel.set(vx, vy, vz);
    slot.life = life;
    slot.maxLife = life;
    slot.baseOpacity = baseOpacity;
    slot.gravity = gravity;
    slot.grow = grow;
  }

  private spawnDustBurst(x: number, y: number, z: number, count = 6, color = 0xc99c6b) {
    for (let i = 0; i < count; i++) {
      this.spawnPooledParticle(
        x,
        y,
        z,
        (Math.random() - 0.5) * 4.2,
        1.2 + Math.random() * 3.2,
        (Math.random() - 0.5) * 4.2,
        0.14 + Math.random() * 0.16,
        color,
        0.72,
        0.45 + Math.random() * 0.35,
        3.5,
        1.5,
      );
    }
  }

  private armSwingTimer = 0;
  private swingPlayerArm(isShot = false) {
    this.armSwingTimer = isShot ? 0.18 : 0.28;
  }

  private getPlayerPos(): THREE.Vector3 {
    if (this.playerRagdoll) return this.playerRagdoll.getTorsoPosition(_playerPos);
    if (this.activeVehicle) {
      const vt = this.activeVehicle.body.translation();
      return _playerPos.set(vt.x, vt.y, vt.z);
    }
    if (!this.playerBody) return _playerPos.set(0, 1, 18);
    const t = this.playerBody.translation();
    return _playerPos.set(t.x, t.y, t.z);
  }

  private findBestTarget(maxDist = 20): NpcEntity | null {
    const p = this.getPlayerPos();
    const fwdX = -Math.sin(this.cameraYaw);
    const fwdZ = -Math.cos(this.cameraYaw);
    let best: NpcEntity | null = null;
    let bestScore = Infinity;

    for (const npc of this.npcs) {
      if (npc.state === 'dead') continue;
      const t = npc.body.translation();
      const dx = t.x - p.x;
      const dz = t.z - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist > maxDist || dist < 0.2) continue;
      const dot = (dx * fwdX + dz * fwdZ) / dist;
      if (dot < 0.45) continue;
      const score = dist * (1.35 - dot);
      if (score < bestScore) {
        bestScore = score;
        best = npc;
      }
    }
    return best;
  }

  private bindEvents() {
    const onResize = () => {
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      this.keys[e.code] = true;
      if (!this.started) return;

      if (e.code === 'KeyG') this.triggerAction('greet');
      else if (e.code === 'KeyT') this.triggerAction('antagonize');
      else if (e.code === 'KeyF') this.triggerAction('shove');
      else if (e.code === 'KeyC') this.toggleCustomizeOpen();
      else if (e.code === 'KeyR') {
        if (this.playerDead) this.respawnNow();
        else if (this.currentTarget) this.triggerAction('rob');
        else this.startReload();
      } else if (e.code === 'KeyQ') this.triggerAction('lasso');
      else if (e.code === 'KeyB') this.togglePlayerRagdoll();
      else if (e.code === 'KeyE') this.toggleMountHorse();
      else if (e.code === 'KeyH') this.whistleHorse();
      else if (e.code === 'KeyX' || e.code === 'Tab') {
        e.preventDefault();
        this.toggleDeadEye();
      } else if (e.code === 'Digit1') this.setWeapon('revolver');
      else if (e.code === 'Digit2') this.setWeapon('deagle');
      else if (e.code === 'Digit3') this.setWeapon('shotgun');
      else if (e.code === 'Digit4') this.setWeapon('repeater');
      else if (e.code === 'Digit5') this.setWeapon('lasso');
      else if (e.code === 'Digit6') this.setWeapon('fists');
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keys[e.code] = false;
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!this.started) return;
      const sensitivity = 0.0028;
      if (this.pointerLocked) {
        this.cameraYaw -= e.movementX * sensitivity;
        this.cameraPitch = THREE.MathUtils.clamp(this.cameraPitch + e.movementY * sensitivity, -0.32, 0.92);
      } else if (this.isMouseDragging) {
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        this.cameraYaw -= dx * 0.0042;
        this.cameraPitch = THREE.MathUtils.clamp(this.cameraPitch + dy * 0.0042, -0.32, 0.92);
      }
    };

    const canvas = this.renderer.domElement;
    const onMouseDown = (e: MouseEvent) => {
      if (!this.started) return;
      this.audio.unlock();
      if (e.button === 2) {
        this.isAiming = true;
        return;
      }
      if (e.button === 0) {
        this.isMouseDragging = true;
        this.dragStartX = e.clientX;
        this.dragStartY = e.clientY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        if (!this.pointerLocked) {
          this.requestMouseLock();
          if (this.isAiming) this.fireActiveTool();
        } else {
          this.fireActiveTool();
        }
      }
    };

    const onClickFire = (e: MouseEvent) => {
      if (!this.started || this.pointerLocked) return;
      if (e.button === 0 && !this.isAiming) {
        // Short click triggers shot only when the pointer barely moved (fallback when lock isn't active)
        if (Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY) < 6) {
          this.fireActiveTool();
        }
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 2) this.isAiming = false;
      if (e.button === 0) this.isMouseDragging = false;
    };

    const onContext = (e: Event) => e.preventDefault();
    const onPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === canvas;
      this.emitHud('');
    };

    const onWheel = (e: WheelEvent) => {
      if (!this.started || this.playerDead) return;
      const order: ActiveWeapon[] = ['revolver', 'deagle', 'shotgun', 'repeater', 'lasso', 'fists'];
      const idx = order.indexOf(this.activeWeapon);
      const next = (idx + (e.deltaY > 0 ? 1 : -1) + order.length) % order.length;
      this.setWeapon(order[next]);
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('wheel', onWheel, { passive: true });
    canvas.addEventListener('mousedown', onMouseDown);
    canvas.addEventListener('click', onClickFire);
    canvas.addEventListener('contextmenu', onContext);
    document.addEventListener('pointerlockchange', onPointerLockChange);

    this.cleanupListeners = () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('mousedown', onMouseDown);
      canvas.removeEventListener('click', onClickFire);
      canvas.removeEventListener('contextmenu', onContext);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
    };
  }

  private requestMouseLock() {
    const canvas = this.renderer?.domElement;
    if (!canvas || this.pointerLocked || document.pointerLockElement === canvas) return;
    try {
      const res = (canvas.requestPointerLock as unknown as () => Promise<void> | void)?.();
      if (res && typeof res.catch === 'function') {
        res.catch(() => {});
      }
    } catch {
      // Sandboxed environments may block pointer lock; drag-look fallback stays active.
    }
  }

  private fireActiveTool() {
    if (
      this.activeWeapon === 'revolver' ||
      this.activeWeapon === 'deagle' ||
      this.activeWeapon === 'shotgun' ||
      this.activeWeapon === 'repeater'
    ) {
      this.fireGun(this.activeWeapon);
    } else if (this.activeWeapon === 'lasso') {
      this.triggerAction('lasso');
    } else {
      this.triggerAction('shove');
    }
  }

  private cleanupListeners: () => void = () => {};

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = () => {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    // Slow-Mo slows world simulation & audio pitch while letting player aim smoothly!
    const worldScale = this.playerDead ? 0.28 : this.deadEyeActive ? 0.28 : 1.0;
    const dt = rawDt * worldScale;
    this.elapsed += rawDt;
    this.audio.setTimeScale(this.playerDead ? 0.35 : this.deadEyeActive ? 0.45 : 1.0);

    if (this.deadEyeActive) {
      this.deadEye = Math.max(0, this.deadEye - rawDt * 18);
      if (this.deadEye <= 0) {
        this.deadEyeActive = false;
        this.audio.playDeadEye(false);
      }
    } else {
      this.deadEye = Math.min(100, this.deadEye + rawDt * 6.5);
    }

    if (this.playerDead) {
      this.deathFade = Math.min(1, this.deathFade + rawDt * 0.85);
      this.deathOrbitAngle += rawDt * 0.34;
      if (this.playerRagdoll) {
        const prt = this.playerRagdoll.getTorsoPosition(_playerPos);
        this.playerRagdoll.update(dt, false, this.elapsed, groundHeightAt(prt.x, prt.z));
        this.playerRagdoll.sync();
      }
      this.playerRespawnTimer -= rawDt;
      if (this.playerRespawnTimer <= 0) {
        this.respawnNow();
      }
    } else {
      this.deathFade = Math.max(0, this.deathFade - rawDt * 2.5);
    }

    this.updateTimers(rawDt);
    this.updatePlayer(rawDt, dt);
    this.updateHorse(dt);
    this.updateNpcs(dt);
    this.updateLasso(dt);

    // Step real Rapier3D physics world!
    this.rapierWorld.timestep = dt;
    this.rapierWorld.step();

    this.syncDynamicProps(dt);
    this.updateEnvironment(dt);
    this.updateParticlesAndTracers(rawDt);
    this.bloodSystem?.update(dt, this.elapsed);
    this.updateCamera(rawDt);

    this.currentTarget = this.started ? this.findBestTarget(18) : null;

    this.renderer.render(this.scene, this.camera);

    this.hudEmitAccum += rawDt;
    if (this.hudEmitAccum >= 0.085) {
      this.hudEmitAccum = 0;
      this.emitHud('');
    }

    if (this.isSoftwareGl) this.afterDraw(this.tick);
    else this.frameId = requestAnimationFrame(this.tick);
  };

  private updateTimers(rawDt: number) {
    if (this.fireCooldown > 0) this.fireCooldown -= rawDt;
    if (this.hitMarker > 0) this.hitMarker = Math.max(0, this.hitMarker - rawDt * 4.5);
    if (this.damageFlash > 0) this.damageFlash = Math.max(0, this.damageFlash - rawDt * 2.4);
    if (this.shakeIntensity > 0) this.shakeIntensity = Math.max(0, this.shakeIntensity - rawDt * 2.2);
    if (this.muzzleFlashTimer > 0) {
      this.muzzleFlashTimer -= rawDt;
      if (this.muzzleFlashTimer <= 0) {
        this.muzzleLight.intensity = 0;
        if (this.playerRig) this.playerRig.muzzleFlash.visible = false;
      }
    }
    if (this.gunSmokeTimer > 0) this.gunSmokeTimer = Math.max(0, this.gunSmokeTimer - rawDt);
    if (this.flinchTimer > 0) this.flinchTimer = Math.max(0, this.flinchTimer - rawDt);
    if (this.armSwingTimer > 0) this.armSwingTimer = Math.max(0, this.armSwingTimer - rawDt);
    if (this.underAttackTimer > 0) this.underAttackTimer = Math.max(0, this.underAttackTimer - rawDt);

    // Critically damped spring-damper weapon recoil solver
    const springK = 220;
    const dampD = 22;
    this.recoilVel += (-springK * this.recoilKick - dampD * this.recoilVel) * rawDt;
    this.recoilKick = Math.max(0, this.recoilKick + this.recoilVel * rawDt);
    this.recoilPitch = THREE.MathUtils.damp(this.recoilPitch, 0, 14, rawDt);
    this.recoilYaw = THREE.MathUtils.damp(this.recoilYaw, 0, 14, rawDt);
    this.camRecoilPitch = THREE.MathUtils.damp(this.camRecoilPitch, 0, 15, rawDt);
    this.camRecoilYaw = THREE.MathUtils.damp(this.camRecoilYaw, 0, 15, rawDt);
    this.fovPunch = THREE.MathUtils.damp(this.fovPunch, 0, 13, rawDt);
    this.slideKick = THREE.MathUtils.damp(this.slideKick, 0, 22, rawDt);
    this.drawProgress = Math.min(1, this.drawProgress + rawDt * 4.4);

    // M870 pump rack timing & 12-gauge red shell ejection mid-stroke
    if (this.pumpAnimTimer > 0) {
      this.pumpAnimTimer = Math.max(0, this.pumpAnimTimer - rawDt);
      if (!this.pumpShellEjected && this.pumpAnimTimer < 0.25) {
        this.pumpShellEjected = true;
        this.audio.playSlideRack();
        this.spawnShellCasing('shotgun');
      }
    }

    if (this.reloading) {
      this.reloadTimer -= rawDt;
      const prog = 1 - Math.max(0, this.reloadTimer / Math.max(0.1, this.reloadDuration));
      const k = this.activeWeapon;
      if (!this.reloadMagDropped && prog >= 0.22 && (k === 'revolver' || k === 'deagle' || k === 'repeater')) {
        this.reloadMagDropped = true;
        this.spawnShellCasing(k, true);
      }
      if (!this.reloadRackPlayed && prog >= 0.68 && (k === 'revolver' || k === 'deagle' || k === 'shotgun' || k === 'repeater')) {
        this.reloadRackPlayed = true;
        this.audio.playSlideRack();
      }
      if (this.reloadTimer <= 0) {
        this.reloading = false;
        if (k === 'revolver' || k === 'deagle' || k === 'shotgun' || k === 'repeater') {
          this.weaponAmmo[k] = this.weaponMaxAmmo[k];
          this.ammo = this.weaponAmmo[k];
        }
      }
    }

    if (this.wantedLevel > 0) {
      this.wantedCooldown -= rawDt;
      if (this.wantedCooldown <= 0) {
        this.wantedLevel = Math.max(0, this.wantedLevel - 1);
        this.wantedCooldown = 22;
        if (this.wantedLevel === 0) this.pushNotif('Police lost your trail', 'clear');
      }
    }

    for (let i = this.notifications.length - 1; i >= 0; i--) {
      this.notifications[i].timer -= rawDt;
      if (this.notifications[i].timer <= 0) this.notifications.splice(i, 1);
    }
  }

  private updatePlayer(rawDt: number, dt: number) {
    if (!this.started) {
      // Gentle scenic orbit on start screen over live Red Mesa town
      this.cameraYaw += rawDt * 0.1;
      return;
    }
    if (this.playerDead) return;

    // Arrow key camera turn convenience
    if (this.keys['ArrowLeft']) this.cameraYaw += rawDt * 2.1;
    if (this.keys['ArrowRight']) this.cameraYaw -= rawDt * 2.1;

    const fwdInput = (this.keys['KeyW'] || this.keys['ArrowUp'] ? 1 : 0) - (this.keys['KeyS'] || this.keys['ArrowDown'] ? 1 : 0);
    const sideInput = (this.keys['KeyD'] ? 1 : 0) - (this.keys['KeyA'] ? 1 : 0);
    const sprinting = !!(this.keys['ShiftLeft'] || this.keys['ShiftRight']);

    if (this.playerImpactCooldown > 0) this.playerImpactCooldown -= rawDt;

    if (this.playerRagdoll) {
      const prt = this.playerRagdoll.getTorsoPosition(_playerPos);
      this.playerRagdoll.update(dt, true, this.elapsed, groundHeightAt(prt.x, prt.z));
      this.playerRagdoll.sync();
      const rt = this.playerRagdoll.getTorsoPosition(_playerPos);
      const pCur = this.playerBody.translation();
      const moveSq = (rt.x - pCur.x) ** 2 + (rt.y - pCur.y) ** 2 + (rt.z - pCur.z) ** 2;
      if (moveSq > 0.0004) {
        this.playerBody.setTranslation({ x: rt.x, y: rt.y, z: rt.z }, false);
      }

      // True 3D vector deceleration impact detection (torso + head, handles bounces & multi-frame slope slams!)
      const curTorsoV = this.playerRagdoll.getTorsoVelocity(_v2);
      const curHeadV = this.playerRagdoll.getHeadVelocity(_v3);
      if (this.hasPlayerPrevVel && this.playerRagdoll.getAge() > 0.22) {
        const dtTorsoX = curTorsoV.x - this.prevPlayerTorsoVel.x;
        const dtTorsoY = curTorsoV.y - this.prevPlayerTorsoVel.y;
        const dtTorsoZ = curTorsoV.z - this.prevPlayerTorsoVel.z;
        const torsoDot =
          this.prevPlayerTorsoVel.x * dtTorsoX +
          this.prevPlayerTorsoVel.y * dtTorsoY +
          this.prevPlayerTorsoVel.z * dtTorsoZ;
        const torsoDeltaV = torsoDot < 0 ? Math.hypot(dtTorsoX, dtTorsoY, dtTorsoZ) : 0;

        const dtHeadX = curHeadV.x - this.prevPlayerHeadVel.x;
        const dtHeadY = curHeadV.y - this.prevPlayerHeadVel.y;
        const dtHeadZ = curHeadV.z - this.prevPlayerHeadVel.z;
        const headDot =
          this.prevPlayerHeadVel.x * dtHeadX +
          this.prevPlayerHeadVel.y * dtHeadY +
          this.prevPlayerHeadVel.z * dtHeadZ;
        const headDeltaV = headDot < 0 ? Math.hypot(dtHeadX, dtHeadY, dtHeadZ) * 1.15 : 0;

        // Only accumulate truly hard slams (ignores normal gravity flops, rolling & pressing [B] on flat ground)
        const frameImpact = Math.max(torsoDeltaV, headDeltaV);
        if (frameImpact >= 7.5) {
          this.playerImpactAccum += frameImpact;
        } else {
          this.playerImpactAccum = Math.max(0, this.playerImpactAccum - rawDt * 38);
        }

        if (this.playerImpactCooldown <= 0 && this.playerImpactAccum >= 11.5) {
          const force = this.playerImpactAccum;
          this.playerImpactAccum = 0;
          this.playerImpactCooldown = 0.42;
          const dmg = Math.min(45, Math.max(4, Math.round((force - 9.0) * 3.2)));
          this.damagePlayer(dmg);
          this.audio.playImpact(Math.min(1.5, force / 16));
          this.shakeIntensity = Math.max(this.shakeIntensity, Math.min(0.65, force / 24));
          this.spawnDustBurst(rt.x, rt.y, rt.z, 6);
          this.pushNotif(`Hard Impact · -${dmg} HP`, 'bounty');
        }
      }
      this.prevPlayerTorsoVel.copy(curTorsoV);
      this.prevPlayerHeadVel.copy(curHeadV);
      this.hasPlayerPrevVel = true;
      return;
    }

    if (this.activeVehicle) {
      const v = this.activeVehicle;
      this.prevPlayerVy = 0;
      this.playerWasGrounded = true;
      v.body.wakeUp();

      const vt = v.body.translation();
      const vr = v.body.rotation();
      const lv = v.body.linvel();
      const av = v.body.angvel();
      _quat.set(vr.x, vr.y, vr.z, vr.w);

      const fwd = _v1.set(0, 0, 1).applyQuaternion(_quat);
      const right = _v2.set(-1, 0, 0).applyQuaternion(_quat);
      const up = _v3.set(0, 1, 0).applyQuaternion(_quat);

      const fwdSpeed = v.controller.currentVehicleSpeed();
      const absFwd = Math.abs(fwdSpeed);
      const boosting = sprinting && this.stamina > 2 && fwdInput > 0;
      const handbrake = !!this.keys['Space'];
      const topSpeed = boosting ? v.boostSpeed : v.maxSpeed;

      if (boosting) this.stamina = Math.max(0, this.stamina - rawDt * 12);
      else this.stamina = Math.min(100, this.stamina + rawDt * 16);

      // Rapier DynamicRayCastVehicleController engine force, brakes & drift friction
      let engine = 0;
      let frontBrake = 0;
      let rearBrake = 0;
      const peakForce = boosting ? v.engineForce * 1.45 : v.engineForce;

      if (fwdInput > 0) {
        if (fwdSpeed < -1.0) {
          frontBrake = v.maxBrake;
          rearBrake = v.maxBrake;
        } else {
          const speedTaper = THREE.MathUtils.clamp(1 - (fwdSpeed - (topSpeed - 6)) / 10, 0, 1);
          engine = peakForce * speedTaper;
        }
      } else if (fwdInput < 0) {
        if (fwdSpeed > 1.0) {
          frontBrake = v.maxBrake;
          rearBrake = v.maxBrake;
        } else {
          const revTaper = THREE.MathUtils.clamp(1 - (Math.abs(fwdSpeed) - 10) / 5, 0, 1);
          engine = -peakForce * 0.68 * revTaper;
        }
      } else {
        // Gentle rolling resistance when coasting
        frontBrake = v.maxBrake * 0.14;
        rearBrake = v.maxBrake * 0.14;
      }

      if (handbrake) {
        rearBrake = v.maxBrake * 1.6;
        engine *= 0.25;
      }

      // Smooth front-wheel steering using Rapier steering radians (positive = left)
      const maxSteer = v.kind === 'atv' ? 0.56 : 0.48;
      const steerTarget = -sideInput * maxSteer * (1 - Math.min(0.45, absFwd / 55));
      v.steerAngle = THREE.MathUtils.damp(v.steerAngle, steerTarget, 10, rawDt);

      // Apply per-wheel controls (AWD 40/60 power split for responsive launches + curb climbing)
      const rearSlip = handbrake ? 1.15 : v.kind === 'atv' ? 3.0 : 3.2;
      for (let i = 0; i < 4; i++) {
        const isFront = i < 2;
        v.controller.setWheelEngineForce(i, engine * (isFront ? 0.42 : 0.58));
        v.controller.setWheelBrake(i, isFront ? frontBrake : rearBrake);
        v.controller.setWheelSteering(i, isFront ? v.steerAngle : 0);
        if (!isFront) {
          v.controller.setWheelFrictionSlip(i, rearSlip);
        }
      }

      // Subtle anti-flip recovery only if heavily rolled onto roof/side
      if (up.y < 0.25) {
        v.body.setAngvel(
          {
            x: THREE.MathUtils.damp(av.x, -fwd.y * 5.5, 4, rawDt),
            y: av.y * 0.9,
            z: THREE.MathUtils.damp(av.z, right.y * 5.5, 4, rawDt),
          },
          true,
        );
      }

      // World boundary gentle clamp
      if (Math.abs(vt.x) > WORLD_HALF - 18 || Math.abs(vt.z) > WORLD_HALF - 18) {
        const cx = THREE.MathUtils.clamp(vt.x, -WORLD_HALF + 18, WORLD_HALF - 18);
        const cz = THREE.MathUtils.clamp(vt.z, -WORLD_HALF + 18, WORLD_HALF - 18);
        v.body.setTranslation({ x: cx, y: vt.y, z: cz }, true);
        v.body.setLinvel({ x: lv.x * -0.2, y: lv.y, z: lv.z * -0.2 }, true);
      }

      // Gently trail camera behind car heading when driving forward
      if (fwdInput > 0 && fwdSpeed > 2.2) {
        const desiredCamYaw = Math.atan2(fwd.x, fwd.z) + Math.PI;
        this.cameraYaw = this.lerpAngle(this.cameraYaw, desiredCamYaw, rawDt * 2.2);
      }

      // Sync mounted playerBody to vehicle seat
      this.playerBody.setTranslation({ x: vt.x, y: vt.y + 0.55, z: vt.z }, true);
      this.playerBody.setLinvel({ x: 0, y: 0, z: 0 }, true);

      if (v.kind === 'atv') {
        const seatY = vt.y - v.halfH + 0.34;
        this.playerRig.root.visible = true;
        this.playerRig.root.position.set(vt.x, seatY, vt.z);
        this.playerRig.root.quaternion.copy(_quat);
        this.playerRig.leftLegPivot.rotation.set(-0.75, 0, -0.32);
        this.playerRig.rightLegPivot.rotation.set(-0.75, 0, 0.32);
        this.playerRig.leftKneePivot.rotation.set(0.95, 0, 0);
        this.playerRig.rightKneePivot.rotation.set(0.95, 0, 0);
        this.playerRig.leftArmPivot.rotation.set(-0.45, 0, 0);
        this.playerRig.rightArmPivot.rotation.set(-0.45, 0, 0);
        this.playerRig.leftElbowPivot.rotation.set(-0.72, 0, 0);
        this.playerRig.rightElbowPivot.rotation.set(-0.72, 0, 0);
      } else {
        this.playerRig.root.visible = false;
      }

      // Tire dust & drift smoke
      if (absFwd > 2.0 || (handbrake && absFwd > 1.0)) {
        this.footstepAccum += rawDt * (handbrake ? 14 : boosting ? 7 : 3.5);
        if (this.footstepAccum >= 1) {
          this.footstepAccum = 0;
          const rearX = vt.x - fwd.x * (v.halfL * 0.72);
          const rearZ = vt.z - fwd.z * (v.halfL * 0.72);
          this.spawnDustBurst(rearX, vt.y - v.halfH + 0.12, rearZ, handbrake ? 4 : 2);
        }
      }
      return;
    }

    // On-foot Rapier3D velocity control
    const speed = sprinting && this.stamina > 4 ? 10.5 : 5.8;
    const fx = -Math.sin(this.cameraYaw);
    const fz = -Math.cos(this.cameraYaw);
    const rx = Math.cos(this.cameraYaw);
    const rz = -Math.sin(this.cameraYaw);

    let vx = (fx * fwdInput + rx * sideInput);
    let vz = (fz * fwdInput + rz * sideInput);
    const len = Math.hypot(vx, vz);
    if (len > 0.01) {
      vx = (vx / len) * speed;
      vz = (vz / len) * speed;
      const moveYaw = Math.atan2(vx, vz);
      this.playerYaw = this.lerpAngle(this.playerYaw, moveYaw, rawDt * 12);
      this.playerWalkCycle += rawDt * (sprinting ? 14 : 9);
      this.footstepAccum += rawDt * (sprinting ? 3.2 : 2.1);
      if (this.footstepAccum >= 1) {
        this.footstepAccum = 0;
        this.audio.playFootstep(false);
      }
      if (sprinting) this.stamina = Math.max(0, this.stamina - rawDt * 14);
    } else {
      this.stamina = Math.min(100, this.stamina + rawDt * 18);
    }

    if (this.isAiming) {
      this.playerYaw = this.lerpAngle(this.playerYaw, this.cameraYaw + Math.PI, rawDt * 16);
    }

    const curVel = this.playerBody.linvel();
    let vy = curVel.y;
    const pt = this.playerBody.translation();
    const gY = groundHeightAt(pt.x, pt.z);
    const grounded = pt.y - gY < 1.18;

    // On-foot fall damage only when landing hard from tall drops (never on normal jumps/curbs)
    if (!this.playerWasGrounded && grounded && this.prevPlayerVy < -14.0) {
      const dmg = Math.min(60, Math.max(4, Math.round((Math.abs(this.prevPlayerVy) - 12.5) * 3.5)));
      this.damagePlayer(dmg);
      this.audio.playImpact(Math.min(1.4, Math.abs(this.prevPlayerVy) / 16));
      this.shakeIntensity = Math.max(this.shakeIntensity, this.prevPlayerVy < -19 ? 0.6 : 0.35);
      this.spawnDustBurst(pt.x, gY + 0.15, pt.z, 7);
      this.pushNotif(`Fall damage · -${dmg} HP`, 'bounty');
    }
    this.playerWasGrounded = grounded;
    this.prevPlayerVy = vy;

    if (this.keys['Space'] && grounded) {
      vy = 8.4;
      this.playerWasGrounded = false;
      this.prevPlayerVy = vy;
    }

    this.playerBody.setLinvel({ x: vx, y: vy, z: vz }, true);

    // Cinema-grade full-body procedural animation (locomotion, two-handed aim, recoil springs, reload choreography, draw arc!)
    this.playerRig.root.position.set(pt.x, pt.y - 0.88, pt.z);
    this.playerRig.root.rotation.set(0, this.playerYaw, 0);

    const moving = len > 0.01;
    const targetSpeed = moving ? (sprinting ? 1.0 : 0.56) : 0.0;
    this.smoothMoveSpeed = THREE.MathUtils.damp(this.smoothMoveSpeed, targetSpeed, 10, rawDt);
    const airborne = !grounded;
    const breath = Math.sin(this.elapsed * 2.15) * 0.012;
    const isGun =
      this.activeWeapon === 'revolver' ||
      this.activeWeapon === 'deagle' ||
      this.activeWeapon === 'shotgun' ||
      this.activeWeapon === 'repeater';
    const isLongGun = this.activeWeapon === 'shotgun' || this.activeWeapon === 'repeater';
    const aimTarget = isGun && (this.isAiming || this.armSwingTimer > 0 || this.reloading) ? 1.0 : 0.0;
    this.aimBlend = THREE.MathUtils.damp(this.aimBlend, aimTarget, 14, rawDt);

    // Smooth strafe/acceleration torso lean & hip bob
    const leanZTarget = -sideInput * (sprinting ? 0.14 : 0.08);
    const leanXTarget = fwdInput * (sprinting ? 0.16 : 0.06) + this.smoothMoveSpeed * 0.05;
    this.moveLeanX = THREE.MathUtils.damp(this.moveLeanX, leanXTarget, 9, rawDt);
    this.moveLeanZ = THREE.MathUtils.damp(this.moveLeanZ, leanZTarget, 9, rawDt);

    const wPhase = this.playerWalkCycle;
    const hipBob = Math.abs(Math.sin(wPhase)) * (sprinting ? 0.075 : 0.04) * this.smoothMoveSpeed;
    const swing = Math.sin(wPhase) * (sprinting ? 0.78 : 0.52) * this.smoothMoveSpeed;
    const counterTwist = Math.sin(wPhase) * (sprinting ? 0.16 : 0.085) * this.smoothMoveSpeed * (1 - this.aimBlend * 0.8);
    const recoilLean = -this.recoilPitch * 0.34;
    const flinchX = this.flinchTimer > 0 ? Math.sin(this.flinchTimer * 28) * this.flinchTimer * 0.45 : 0;

    // Reload choreography progress (0..1)
    const rProg = this.reloading ? 1 - Math.max(0, this.reloadTimer / Math.max(0.1, this.reloadDuration)) : 0;
    const rBell = this.reloading ? Math.sin(Math.min(1, rProg) * Math.PI) : 0;
    const rDrop = this.reloading && rProg < 0.5 ? Math.sin((rProg / 0.5) * Math.PI) : 0;
    const rRack = this.reloading && rProg > 0.58 && rProg < 0.86 ? Math.sin(((rProg - 0.58) / 0.28) * Math.PI) : 0;
    const drawLift = 1 - Math.pow(1 - this.drawProgress, 3);

    this.playerRig.bodyPivot.position.y = 0.92 + hipBob + breath;
    this.playerRig.bodyPivot.rotation.set(
      this.moveLeanX + recoilLean + flinchX + rBell * 0.08,
      counterTwist + this.aimBlend * -0.14 + rBell * -0.18 + this.recoilYaw * 0.35,
      this.moveLeanZ + rBell * 0.06,
    );

    // Subtle head look pitch tracking
    const lookPitch = THREE.MathUtils.clamp(-this.cameraPitch * 0.55, -0.35, 0.35);
    this.playerRig.headPivot.rotation.set(
      lookPitch * (0.4 + this.aimBlend * 0.6) - this.recoilPitch * 0.18 + flinchX * 0.6,
      this.aimBlend * 0.14 + rBell * 0.12,
      breath * 1.4,
    );

    // Articulated legs with airborne tuck
    if (airborne) {
      this.playerRig.leftLegPivot.rotation.set(-0.42, 0, -0.05);
      this.playerRig.rightLegPivot.rotation.set(0.28, 0, 0.05);
      this.playerRig.leftKneePivot.rotation.set(0.72, 0, 0);
      this.playerRig.rightKneePivot.rotation.set(0.55, 0, 0);
    } else {
      const kneeFlexL = Math.max(0.05, Math.cos(wPhase) * (sprinting ? 0.9 : 0.5) + 0.14) * this.smoothMoveSpeed + 0.04;
      const kneeFlexR = Math.max(0.05, -Math.cos(wPhase) * (sprinting ? 0.9 : 0.5) + 0.14) * this.smoothMoveSpeed + 0.04;
      this.playerRig.leftLegPivot.rotation.set(swing, 0, 0);
      this.playerRig.rightLegPivot.rotation.set(-swing, 0, 0);
      this.playerRig.leftKneePivot.rotation.set(kneeFlexL, 0, 0);
      this.playerRig.rightKneePivot.rotation.set(kneeFlexR, 0, 0);
    }

    // Arms: Two-handed Weaver/C-clamp aim, draw arc, crisp recoil snap, and full 4-beat tactical reload!
    if (isGun) {
      const aimPitch = -Math.PI / 2 + THREE.MathUtils.clamp(-this.cameraPitch * 0.85, -0.58, 0.68);
      const restRightX = swing * 0.45 + 0.18;
      const restRightElbow = moving ? (sprinting ? -1.05 : -0.52) : -0.44 + breath * 1.5;

      // Weapon draw raise arc
      const drawDrop = (1 - drawLift) * 0.95;

      // Firing recoil snap & pump dip
      const recUp = -this.recoilPitch * 0.95;
      const recBack = this.recoilKick * 0.14;
      const pumpDip = this.pumpAnimTimer > 0 ? Math.sin((this.pumpAnimTimer / 0.44) * Math.PI) * 0.16 : 0;

      // Right gun arm
      const targetRArmX =
        THREE.MathUtils.lerp(restRightX, aimPitch, this.aimBlend) +
        drawDrop +
        recUp +
        pumpDip +
        rBell * 0.32;
      const targetRArmY = this.aimBlend * -0.06 + this.recoilYaw * 0.8 + rBell * 0.38;
      const targetRArmZ = this.aimBlend * -0.04 + rBell * -0.28;
      this.playerRig.rightArmPivot.rotation.set(targetRArmX, targetRArmY, targetRArmZ);
      this.playerRig.rightElbowPivot.rotation.set(
        THREE.MathUtils.lerp(restRightElbow, -0.08, this.aimBlend) - recBack * 2.2 - rBell * 0.45,
        0,
        rBell * 0.28,
      );

      // Left support arm: crosses chest to cup pistol grip or hold rifle handguard, drops empty mag, slams fresh mag, racks slide!
      if (this.reloading) {
        const reachMag = rProg < 0.6 ? -0.95 - rDrop * 0.38 : -1.42 + rRack * -0.18;
        const reachCross = rProg < 0.6 ? 0.56 : 0.48 - rRack * 0.12;
        this.playerRig.leftArmPivot.rotation.set(reachMag, reachCross, 0.28);
        this.playerRig.leftElbowPivot.rotation.set(rProg < 0.6 ? -1.15 + rDrop * 0.45 : -0.95 - rRack * 0.35, 0, 0);
      } else if (this.aimBlend > 0.05) {
        const supportReachX = isLongGun ? aimPitch - 0.06 : aimPitch + 0.16;
        const supportYaw = isLongGun ? 0.48 : 0.58;
        const supportElbow = isLongGun ? -0.52 - pumpDip * 1.8 : -0.68 - recBack * 1.4;
        this.playerRig.leftArmPivot.rotation.set(
          THREE.MathUtils.lerp(-swing * 0.58, supportReachX + recUp * 0.65, this.aimBlend),
          THREE.MathUtils.lerp(0, supportYaw, this.aimBlend),
          THREE.MathUtils.lerp(0, -0.16, this.aimBlend),
        );
        this.playerRig.leftElbowPivot.rotation.set(
          THREE.MathUtils.lerp(moving ? -0.65 : -0.22, supportElbow, this.aimBlend),
          0,
          0,
        );
      } else {
        this.playerRig.leftArmPivot.rotation.set(-swing * 0.68, 0, 0);
        this.playerRig.leftElbowPivot.rotation.set(moving ? (sprinting ? -1.18 : -0.46) : -0.2, 0, 0);
      }

      // Animate real reciprocating weapon slides, bolts, M870 pump, and detachable mags!
      const glockSlide = this.playerRig.revolverSlide;
      const glockBaseZ = (glockSlide.userData.baseZ as number) ?? 0.075;
      const glockEmptyLock = this.weaponAmmo.revolver === 0 || (this.reloading && this.activeWeapon === 'revolver' && rProg < 0.78);
      const glockOffset = this.activeWeapon === 'revolver' ? (glockEmptyLock ? -0.075 : -this.slideKick * 0.085 - rRack * 0.085) : 0;
      glockSlide.position.z = glockBaseZ + glockOffset;

      const deagleSlide = this.playerRig.deagleSlide;
      const deagleBaseZ = (deagleSlide.userData.baseZ as number) ?? 0.005;
      const deagleEmptyLock = this.weaponAmmo.deagle === 0 || (this.reloading && this.activeWeapon === 'deagle' && rProg < 0.78);
      const deagleOffset = this.activeWeapon === 'deagle' ? (deagleEmptyLock ? -0.082 : -this.slideKick * 0.095 - rRack * 0.095) : 0;
      deagleSlide.position.z = deagleBaseZ + deagleOffset;

      const bolt = this.playerRig.repeaterBolt;
      const boltBaseZ = (bolt.userData.baseZ as number) ?? 0.05;
      const boltOffset = this.activeWeapon === 'repeater' ? -this.slideKick * 0.09 - rRack * 0.1 : 0;
      bolt.position.z = boltBaseZ + boltOffset;

      const pump = this.playerRig.shotgunPump;
      const pumpBaseZ = (pump.userData.baseZ as number) ?? 0.32;
      const pumpStroke = this.pumpAnimTimer > 0 ? Math.sin((this.pumpAnimTimer / 0.44) * Math.PI) * -0.14 : -rRack * 0.14;
      pump.position.z = pumpBaseZ + pumpStroke;

      // Detachable mag slides down & snaps back up during reload!
      const glockMag = this.playerRig.revolverMag;
      const glockMagBaseY = (glockMag.userData.baseY as number) ?? -0.062;
      glockMag.visible = !(this.reloading && this.activeWeapon === 'revolver' && rProg > 0.22 && rProg < 0.48);
      glockMag.position.y = glockMagBaseY - (this.reloading && this.activeWeapon === 'revolver' ? rDrop * 0.18 : 0);

      const deagleMag = this.playerRig.deagleMag;
      const deagleMagBaseY = (deagleMag.userData.baseY as number) ?? -0.068;
      deagleMag.visible = !(this.reloading && this.activeWeapon === 'deagle' && rProg > 0.22 && rProg < 0.48);
      deagleMag.position.y = deagleMagBaseY - (this.reloading && this.activeWeapon === 'deagle' ? rDrop * 0.2 : 0);

      const rifleMag = this.playerRig.repeaterMag;
      const rifleMagBaseY = (rifleMag.userData.baseY as number) ?? -0.085;
      rifleMag.visible = !(this.reloading && this.activeWeapon === 'repeater' && rProg > 0.22 && rProg < 0.48);
      rifleMag.position.y = rifleMagBaseY - (this.reloading && this.activeWeapon === 'repeater' ? rDrop * 0.24 : 0);
    } else {
      // Unarmed / Grapple punches & dynamic swing
      this.playerRig.leftArmPivot.rotation.set(-swing * 0.68, 0, 0);
      this.playerRig.leftElbowPivot.rotation.set(moving ? (sprinting ? -1.18 : -0.46) : -0.2, 0, 0);
      if (this.armSwingTimer > 0) {
        const pSwing = Math.sin((this.armSwingTimer / 0.28) * Math.PI);
        this.playerRig.rightArmPivot.rotation.set(-Math.PI / 2 - pSwing * 0.35, pSwing * 0.25, 0);
        this.playerRig.rightElbowPivot.rotation.set(-0.22, 0, 0);
      } else {
        this.playerRig.rightArmPivot.rotation.set(swing * 0.58, 0, 0);
        this.playerRig.rightElbowPivot.rotation.set(moving ? (sprinting ? -1.1 : -0.42) : -0.2, 0, 0);
      }
    }
    void dt;
  }

  private updateHorse(dt: number) {
    // Sync, drive autopilot call, detect real 3D vector car crashes, spin wheels & hit NPCs for ALL physics vehicles!
    for (const v of this.vehicles) {
      if (v.crashCooldown > 0) v.crashCooldown -= dt;
      const vt = v.body.translation();
      const vr = v.body.rotation();
      const lv = v.body.linvel();
      _quat.set(vr.x, vr.y, vr.z, vr.w);

      // Call ATV autopilot driving force
      if (v.whistleTarget && this.activeVehicle !== v) {
        const p = this.getPlayerPos();
        const dx = p.x - vt.x;
        const dz = p.z - vt.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 4.0) {
          v.whistleTarget = false;
        } else {
          const desiredYaw = Math.atan2(dx, dz);
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), desiredYaw);
          v.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
          const sp = Math.min(14, dist * 1.3);
          v.body.setLinvel({ x: (dx / dist) * sp, y: lv.y, z: (dz / dist) * sp }, true);
        }
      }

      // Zero engine & apply light parking brake on unattended vehicles
      if (this.activeVehicle !== v && !v.whistleTarget) {
        for (let i = 0; i < 4; i++) {
          v.controller.setWheelEngineForce(i, 0);
          v.controller.setWheelBrake(i, v.maxBrake * 0.25);
          v.controller.setWheelSteering(i, 0);
        }
      }

      // Step Rapier's DynamicRayCastVehicleController for suspension, traction & steering
      if (this.activeVehicle === v || v.whistleTarget || !v.body.isSleeping()) {
        const selfHandle = v.chassisCollider.handle;
        const playerHandle = this.playerCollider?.handle;
        v.controller.updateVehicle(dt, undefined, undefined, (col) => {
          return col.handle !== selfHandle && col.handle !== playerHandle;
        });
      }

      // Sync visual mesh directly to Rapier3D physics body
      v.root.position.set(vt.x, vt.y, vt.z);
      v.root.quaternion.copy(_quat);

      const fwd = _v1.set(0, 0, 1).applyQuaternion(_quat);
      const fwdSpeed = v.controller.currentVehicleSpeed();
      const absSpeed = Math.hypot(lv.x, lv.y, lv.z);
      v.speed = fwdSpeed;

      // Animate all 4 wheels from Rapier's real suspension travel, steering angle & spin!
      for (let i = 0; i < 4; i++) {
        const suspLen = v.controller.wheelSuspensionLength(i) ?? v.suspRest;
        const steer = v.controller.wheelSteering(i) ?? 0;
        const rot = v.controller.wheelRotation(i) ?? 0;
        const w = v.wheels[i];
        w.position.y = v.wheelConn[i].y - suspLen;
        w.rotation.y = steer;
        w.rotation.x = rot;
      }
      if (v.atvRig) {
        v.atvRig.neckPivot.rotation.y = v.controller.wheelSteering(0) ?? 0;
      }

      // Keep horsePos synced to ATV for minimap blip
      if (v === this.atvVehicle) {
        this.horsePos.set(vt.x, vt.y, vt.z);
      }

      // True 3D vector deceleration crash detection (poles, trees, barriers, walls, other cars!)
      if (v.hasPrevVel) {
        const dvx = lv.x - v.prevVel.x;
        const dvy = lv.y - v.prevVel.y;
        const dvz = lv.z - v.prevVel.z;
        const dot = v.prevVel.x * dvx + v.prevVel.y * dvy + v.prevVel.z * dvz;
        const decel = dot < 0 ? Math.hypot(dvx, dvy, dvz) : 0;

        if (decel >= 4.8 && v.crashCooldown <= 0) {
          v.crashCooldown = 0.28;
          const sev = THREE.MathUtils.clamp((decel - 4.0) / 14, 0.28, 1.5);
          this.audio.playCarCrash(sev);
          const impactX = vt.x + fwd.x * (v.halfL * 0.75);
          const impactY = vt.y + 0.15;
          const impactZ = vt.z + fwd.z * (v.halfL * 0.75);
          this.applyVehicleDamage(v, Math.round(10 + sev * 26), impactX, impactY, impactZ, sev);

          if (this.activeVehicle === v) {
            this.shakeIntensity = Math.max(this.shakeIntensity, Math.min(0.85, sev * 0.65));
            if (decel >= 8.5) {
              const dmg = Math.max(5, Math.round((decel - 7.0) * 2.6));
              this.damagePlayer(dmg);
              this.pushNotif(`Car crash · -${dmg} HP`, 'bounty');
            }
            // Extreme crash ejects player out into ragdoll!
            if (decel >= 18.5 && !this.playerDead) {
              this.toggleMountHorse();
              this.togglePlayerRagdoll();
              if (this.playerRagdoll) {
                this.playerRagdoll.applyImpulseToZone('torso', v.prevVel.x * 16, 220, v.prevVel.z * 16);
              }
            }
          }
          // Nearby NPCs react to loud crashes
          for (const npc of this.npcs) {
            if (npc.state === 'dead' || npc.state === 'ragdoll') continue;
            const nt = npc.body.translation();
            if (Math.hypot(nt.x - vt.x, nt.z - vt.z) < 16 && npc.speechTimer <= 0) {
              this.speak(npc, pickLine('crash'), 'panic', 2.8);
              if (npc.profile.role === 'townsfolk' && sev > 0.7) {
                npc.state = 'flee';
                npc.stateTimer = 5;
              }
            }
          }
        }
      }
      v.prevVel.set(lv.x, lv.y, lv.z);
      v.hasPrevVel = true;

      // Engine smoke & fire embers on crashed cars!
      if (v.damage >= 35) {
        v.smokeTimer -= dt;
        if (v.smokeTimer <= 0) {
          v.smokeTimer = v.damage >= 75 ? 0.08 : 0.16;
          const hood = _v2.set(0, 0.45, v.halfL * 0.55).applyQuaternion(_quat);
          const isFire = v.damage >= 78 && Math.random() < 0.35;
          this.spawnPooledParticle(
            vt.x + hood.x,
            vt.y + hood.y,
            vt.z + hood.z,
            (Math.random() - 0.5) * 1.1,
            2.2 + Math.random() * 1.6,
            (Math.random() - 0.5) * 1.1,
            isFire ? 0.25 : 0.36 + (v.damage / 100) * 0.24,
            isFire ? 0xff7a1a : v.damage >= 70 ? 0x262626 : 0x9ca3af,
            isFire ? 0.85 : 0.52,
            isFire ? 0.32 : 1.1,
            -1.4,
            1.6,
          );
        }
      }

      // Any fast-moving vehicle (driven OR tumbling wreck!) rams NPCs into articulated ragdolls!
      if (absSpeed > 3.6) {
        const hitRadius = v.kind === 'atv' ? 1.85 : 2.35;
        for (const npc of this.npcs) {
          if (npc.state === 'ragdoll' || npc.state === 'dead') continue;
          const nt = npc.body.translation();
          const dx = nt.x - vt.x;
          const dz = nt.z - vt.z;
          if (Math.hypot(dx, dz) < hitRadius) {
            const spd = Math.max(4, absSpeed);
            const dirX = lv.x / spd;
            const dirZ = lv.z / spd;
            this.audio.playCarCrash(Math.min(1.1, spd / 16));
            this.audio.playScream('horror', 0.65);
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.28);
            this.popNpcHat(npc, dirX * 7, 6.5, dirZ * 7);
            this.carveNpcVoxel(npc, 'torso', _v3.set(nt.x, nt.y + 0.35, nt.z), _v2.set(dirX, 0.4, dirZ), 0.16, spd > 10, 9, 'torso');
            const launch = Math.min(1100, 320 + spd * 42);
            this.enterRagdoll(npc, dirX * launch, 240 + spd * 14, dirZ * launch, 4.2, spd > 9.5 ? 'head' : 'torso', { x: dirX, y: 0.3, z: dirZ });
            if (spd > 9.5) {
              this.carveNpcVoxel(npc, 'head', _v4.set(nt.x, nt.y + 0.72, nt.z), _v2.set(dirX, 0.35, dirZ), 0.16, true, 7, 'head');
            }
            if ((npc.state as NpcState) !== 'dead') this.speak(npc, pickLine('crash'), 'panic', 3.0);
            npc.health -= Math.round(14 + spd * 2.1);
            if (npc.health <= 0 && (npc.state as NpcState) !== 'dead') {
              this.killNpc(npc, spd > 9.5, { x: dirX, y: 0.3, z: dirZ });
              this.spawnGroundSplatter(nt.x, nt.z, 0.8);
            }
          }
        }
      }
    }
  }

  private updateNpcs(dt: number) {
    const p = this.getPlayerPos();

    for (const npc of this.npcs) {
      if (npc.speechTimer > 0) npc.speechTimer -= dt;
      if (npc.attackCooldown > 0) npc.attackCooldown -= dt;
      if (npc.impactCooldown > 0) npc.impactCooldown -= dt;

      const t = npc.body.translation();
      const rot = npc.body.rotation();
      const dxToP = p.x - t.x;
      const dzToP = p.z - t.z;
      const distToP = Math.hypot(dxToP, dzToP);

      if (npc.aggroTimer > 0 && npc.state !== 'fight' && npc.state !== 'shoot') {
        npc.aggroTimer -= dt;
        if (npc.aggroTimer <= 0) npc.attackedPlayer = false;
      }

      // Sync real 6-body articulated Rapier3D ragdoll + Euphoria active muscles & joint limits!
      if (npc.ragdoll) {
        const nrt = npc.ragdoll.getTorsoPosition(_v1);
        npc.ragdoll.update(dt, npc.state !== 'dead', this.elapsed, groundHeightAt(nrt.x, nrt.z));
        npc.ragdoll.sync();
        const rt = npc.ragdoll.getTorsoPosition(_v1);
        const moveSq =
          (rt.x - npc.rig.root.position.x) ** 2 +
          (rt.y - npc.rig.root.position.y) ** 2 +
          (rt.z - npc.rig.root.position.z) ** 2;
        if (moveSq > 0.0004) {
          npc.body.setTranslation({ x: rt.x, y: rt.y, z: rt.z }, false);
          npc.rig.root.position.set(rt.x, rt.y, rt.z);
        }

        // True 3D vector deceleration impact damage (cliffs, dynamite slams, horse launches, wall bounces, head strikes!)
        if (npc.state !== 'dead') {
          const curTorsoV = npc.ragdoll.getTorsoVelocity(_v2);
          const curHeadV = npc.ragdoll.getHeadVelocity(_v3);
          if (npc.hasPrevVel && npc.ragdoll.getAge() > 0.08) {
            const dtTorsoX = curTorsoV.x - npc.prevTorsoVel.x;
            const dtTorsoY = curTorsoV.y - npc.prevTorsoVel.y;
            const dtTorsoZ = curTorsoV.z - npc.prevTorsoVel.z;
            const torsoDot =
              npc.prevTorsoVel.x * dtTorsoX +
              npc.prevTorsoVel.y * dtTorsoY +
              npc.prevTorsoVel.z * dtTorsoZ;
            const torsoDeltaV = torsoDot < 0 ? Math.hypot(dtTorsoX, dtTorsoY, dtTorsoZ) : 0;

            const dtHeadX = curHeadV.x - npc.prevHeadVel.x;
            const dtHeadY = curHeadV.y - npc.prevHeadVel.y;
            const dtHeadZ = curHeadV.z - npc.prevHeadVel.z;
            const headDot =
              npc.prevHeadVel.x * dtHeadX +
              npc.prevHeadVel.y * dtHeadY +
              npc.prevHeadVel.z * dtHeadZ;
            const headDeltaV = headDot < 0 ? Math.hypot(dtHeadX, dtHeadY, dtHeadZ) * 1.15 : 0;

            const headStruck = headDeltaV > torsoDeltaV;
            const frameImpact = Math.max(torsoDeltaV, headDeltaV);
            npc.prevTorsoVel.copy(curTorsoV);
            npc.prevHeadVel.copy(curHeadV);
            if (frameImpact >= 6.8) {
              npc.impactAccum += frameImpact;
            } else {
              npc.impactAccum = Math.max(0, npc.impactAccum - dt * 36);
            }

            if (npc.impactCooldown <= 0 && npc.impactAccum >= 10.5) {
              const force = npc.impactAccum;
              npc.impactAccum = 0;
              npc.impactCooldown = 0.35;
              const dmg = Math.max(5, Math.round((force - 8.2) * 3.4));
              npc.health -= dmg;
              this.audio.playImpact(Math.min(1.4, force / 16));
              if (dmg >= 14) {
                this.audio.playScream(headStruck || dmg >= 22 ? 'horror' : 'pain', 0.48);
              }
              this.spawnDustBurst(rt.x, rt.y, rt.z, 5);
              if (dmg >= 14 || headStruck) {
                const hitZone: HitZone = headStruck ? 'head' : 'torso';
                const hitPt = headStruck ? npc.ragdoll.getHeadPosition(_v4) : _v4.set(rt.x, rt.y, rt.z);
                this.carveNpcVoxel(
                  npc,
                  hitZone,
                  hitPt,
                  _v3.set(0, 0.8, 0),
                  0.14,
                  headStruck || dmg >= 22,
                  7,
                  headStruck ? 'head' : 'torso',
                );
                this.spawnGroundSplatter(rt.x, rt.z, headStruck ? 0.72 : 0.52);
              }
              if ((headStruck || npc.health <= 0) && (npc.state as NpcState) !== 'dead') {
                this.killNpc(npc, headStruck);
                this.spawnGroundSplatter(rt.x, rt.z, 0.85);
              }
            }
          } else {
            npc.prevTorsoVel.copy(curTorsoV);
            npc.prevHeadVel.copy(curHeadV);
            npc.hasPrevVel = true;
          }
        }

        if (npc.state === 'ragdoll') {
          npc.ragdollTimer -= dt;
          if (npc.ragdollTimer <= 0 && npc.health > 0) {
            // Cleanly restore limbs back onto the upright humanoid hierarchy!
            const rest = npc.ragdoll.restore();
            npc.ragdoll = null;
            npc.hasPrevVel = false;
            npc.impactAccum = 0;
            npc.impactCooldown = 0;
            npc.body.setEnabled(true);
            npc.collider.setEnabled(true);
            npc.body.lockRotations(true, true);
            npc.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
            npc.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
            npc.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
            npc.body.setTranslation({ x: rest.x, y: Math.max(groundHeightAt(rest.x, rest.z) + 1.05, rest.y + 0.3), z: rest.z }, true);
            npc.rig.root.position.set(rest.x, Math.max(groundHeightAt(rest.x, rest.z) + 1.05, rest.y + 0.3), rest.z);
            npc.state = 'recover';
            npc.stateTimer = 0.85;
            this.speak(npc, pickLine('recover'), npc.profile.bravery > 0.6 ? 'hostile' : 'panic', 2.4);
          }
        }
        continue;
      }

      // Sync visual root to real Rapier3D rigid body
      npc.rig.root.position.set(t.x, t.y, t.z);
      void rot;

      // Upright standing / active AI
      npc.rig.root.quaternion.setFromEuler(_euler.set(0, npc.yaw, 0));
      npc.rig.bodyPivot.position.y = 0.07;
      npc.rig.contactShadow.visible = true;
      npc.rig.contactShadow.position.y = -0.80;

      let moveSpeed = 0;
      let targetYaw = npc.yaw;

      // Reset poses
      npc.rig.leftArmPivot.rotation.set(0, 0, 0);
      npc.rig.rightArmPivot.rotation.set(0, 0, 0);
      npc.rig.leftElbowPivot.rotation.set(-0.18, 0, 0);
      npc.rig.rightElbowPivot.rotation.set(-0.18, 0, 0);
      npc.rig.leftLegPivot.rotation.set(0, 0, 0);
      npc.rig.rightLegPivot.rotation.set(0, 0, 0);
      npc.rig.leftKneePivot.rotation.set(0.04, 0, 0);
      npc.rig.rightKneePivot.rotation.set(0.04, 0, 0);

      if (npc.state === 'recover') {
        npc.stateTimer -= dt;
        npc.rig.bodyPivot.rotation.x = npc.stateTimer * 0.8;
        npc.rig.leftKneePivot.rotation.x = 0.55 * Math.min(1, npc.stateTimer);
        npc.rig.rightKneePivot.rotation.x = 0.35 * Math.min(1, npc.stateTimer);
        npc.rig.leftElbowPivot.rotation.x = -0.85;
        npc.rig.rightElbowPivot.rotation.x = -0.85;
        if (npc.stateTimer <= 0) {
          npc.rig.bodyPivot.rotation.x = 0;
          if (npc.profile.role === 'sheriff' || npc.profile.role === 'deputy' || npc.profile.role === 'outlaw') {
            npc.state = npc.armed ? 'shoot' : 'fight';
          } else if (npc.profile.role === 'brawler' && npc.disposition < -20) {
            npc.state = 'fight';
          } else {
            npc.state = 'flee';
            npc.stateTimer = 8;
          }
        }
      } else if (npc.state === 'greeted') {
        targetYaw = Math.atan2(dxToP, dzToP);
        npc.rig.rightArmPivot.rotation.set(-1.95, 0, 0.22); // tip hat!
        npc.rig.rightElbowPivot.rotation.set(-0.85, 0, 0);
        npc.stateTimer -= dt;
        if (npc.stateTimer <= 0) npc.state = 'patrol';
      } else if (npc.state === 'surrender') {
        targetYaw = Math.atan2(dxToP, dzToP);
        npc.rig.leftArmPivot.rotation.set(-2.35, 0, -0.3);
        npc.rig.rightArmPivot.rotation.set(-2.35, 0, 0.3);
        npc.rig.leftElbowPivot.rotation.set(-0.62, 0, 0);
        npc.rig.rightElbowPivot.rotation.set(-0.62, 0, 0);
        npc.stateTimer -= dt;
        if (npc.stateTimer <= 0) {
          npc.state = 'flee';
          npc.stateTimer = 7;
        }
      } else if (npc.state === 'witness') {
        // Run toward Sheriff's office (-10, 9) to report crime!
        const wx = -9.5 - t.x;
        const wz = 9.0 - t.z;
        targetYaw = Math.atan2(wx, wz);
        moveSpeed = npc.limping ? 3.2 : 6.4;
        npc.rig.leftElbowPivot.rotation.x = -1.15;
        npc.rig.rightElbowPivot.rotation.x = -1.15;
        this.witnessProgress = Math.min(1, this.witnessProgress + dt / 9.5);
        if (this.witnessProgress >= 1 || Math.hypot(wx, wz) < 3.0) {
          this.escalateWanted(1);
          this.witnessNpc = null;
          this.witnessProgress = 0;
          npc.state = 'flee';
          npc.stateTimer = 8;
        }
      } else if (npc.state === 'flee') {
        targetYaw = Math.atan2(-dxToP, -dzToP);
        moveSpeed = npc.limping ? 2.6 : 6.0;
        npc.rig.leftArmPivot.rotation.z = -0.65;
        npc.rig.rightArmPivot.rotation.z = 0.65;
        npc.rig.leftElbowPivot.rotation.x = -1.15;
        npc.rig.rightElbowPivot.rotation.x = -1.15;
        npc.stateTimer -= dt;
        if (npc.stateTimer <= 0 || distToP > 55) npc.state = 'patrol';
      } else if (npc.state === 'fight') {
        if (this.playerDead || distToP > 32) {
          npc.state = 'patrol';
        } else {
          targetYaw = Math.atan2(dxToP, dzToP);
          npc.rig.leftArmPivot.rotation.x = -0.65;
          npc.rig.leftElbowPivot.rotation.x = -1.3;
          npc.rig.rightArmPivot.rotation.x = -0.55;
          npc.rig.rightElbowPivot.rotation.x = -1.15;
          if (distToP > 2.2) {
            moveSpeed = npc.limping ? 2.5 : 5.4;
          } else if (npc.attackCooldown <= 0) {
            npc.attackCooldown = 1.1;
            this.markAggressor(npc);
            npc.rig.rightArmPivot.rotation.x = -1.55;
            npc.rig.rightElbowPivot.rotation.x = -0.18;
            this.audio.playImpact(0.8);
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.2);
            if (!this.activeVehicle && !this.playerRagdoll) {
              const lenP = Math.max(0.01, distToP);
              this.playerBody.applyImpulse(
                { x: (dxToP / lenP) * 210, y: 80, z: (dzToP / lenP) * 210 },
                true,
              );
            } else if (this.playerRagdoll) {
              const lenP = Math.max(0.01, distToP);
              this.playerRagdoll.applyImpulseToZone(
                'torso',
                (dxToP / lenP) * 140,
                75,
                (dzToP / lenP) * 140,
              );
            }
            this.damagePlayer(8);
          }
        }
      } else if (npc.state === 'shoot') {
        targetYaw = Math.atan2(dxToP, dzToP);
        npc.rig.rightArmPivot.rotation.x = -1.5;
        npc.rig.rightElbowPivot.rotation.x = -0.12;
        if (distToP > 19) moveSpeed = npc.limping ? 2.2 : 4.2;
        if (distToP < 36 && npc.attackCooldown <= 0) {
          npc.attackCooldown = 1.4 + Math.random() * 0.9;
          this.markAggressor(npc);
          this.audio.playGunshot(true);
          const accuracy = npc.profile.role === 'sheriff' ? 0.42 : 0.3;
          if (Math.random() < accuracy && !this.playerDead) {
            this.damagePlayer(npc.profile.role === 'sheriff' ? 10 : 7);
          }
          // Brief tracer
          const tGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(t.x, t.y + 0.5, t.z),
            new THREE.Vector3(p.x + (Math.random() - 0.5) * 1.6, p.y + 0.5, p.z + (Math.random() - 0.5) * 1.6),
          ]);
          const line = new THREE.Line(tGeo, new THREE.LineBasicMaterial({ color: 0xffc278, transparent: true, opacity: 0.75 }));
          this.scene.add(line);
          this.tracers.push({ line, life: 0.08 });
        }
        if (distToP > 58 || (this.wantedLevel === 0 && (npc.profile.role === 'sheriff' || npc.profile.role === 'deputy'))) {
          npc.state = 'patrol';
        }
      } else {
        // Patrol near home location
        const pdx = npc.patrolTarget.x - t.x;
        const pdz = npc.patrolTarget.z - t.z;
        const pdist = Math.hypot(pdx, pdz);
        npc.stateTimer -= dt;
        if (pdist < 1.5 || npc.stateTimer <= 0) {
          npc.stateTimer = 4 + Math.random() * 5;
          npc.patrolTarget.set(
            npc.homePos.x + (Math.random() - 0.5) * 16,
            npc.homePos.y,
            npc.homePos.z + (Math.random() - 0.5) * 16,
          );
        } else {
          targetYaw = Math.atan2(pdx, pdz);
          moveSpeed = npc.limping ? 1.1 : 1.75;
        }

        // Ambient street trash-talk: provoking NPCs swear at you and square up to punch you!
        npc.swearCooldown -= dt;
        if (npc.swearCooldown <= 0 && distToP < 15 && !this.playerDead && npc.speechTimer <= 0) {
          const isHotHead = npc.profile.role === 'brawler' || npc.profile.role === 'outlaw' || npc.profile.temper > 0.55;
          npc.swearCooldown = isHotHead ? 9 + Math.random() * 10 : 18 + Math.random() * 18;
          if (isHotHead ? Math.random() < 0.72 : Math.random() < 0.32) {
            this.speak(npc, pickLine('provoke_swear'), 'hostile', 3.4);
            npc.yaw = Math.atan2(dxToP, dzToP);
            if (!this.activeVehicle) {
              npc.state = 'fight';
              npc.stateTimer = 14;
              npc.disposition = Math.max(-100, npc.disposition - 35);
              npc.attackCooldown = 0.7;
              this.markAggressor(npc);
            }
          }
        }

        // Police auto-engage if player is Wanted
        if ((npc.profile.role === 'sheriff' || npc.profile.role === 'deputy') && this.wantedLevel > 0 && distToP < 36) {
          npc.state = 'shoot';
          this.speak(npc, pickLine('shoot_law'), 'hostile');
        }
      }

      npc.yaw = this.lerpAngle(npc.yaw, targetYaw, dt * 8);
      const vx = Math.sin(npc.yaw) * moveSpeed;
      const vz = Math.cos(npc.yaw) * moveSpeed;
      const cur = npc.body.linvel();
      npc.body.setLinvel({ x: vx, y: cur.y, z: vz }, true);

      if (moveSpeed > 0.2) {
        npc.walkCycle += dt * moveSpeed * 1.9;
        const s = Math.sin(npc.walkCycle);
        const c = Math.cos(npc.walkCycle);
        const amp = npc.limping ? 0.35 : 0.52;
        npc.rig.leftLegPivot.rotation.x = s * amp;
        npc.rig.rightLegPivot.rotation.x = -s * (npc.limping ? 0.14 : amp);
        npc.rig.leftKneePivot.rotation.x = Math.max(0.06, c * amp + 0.12);
        npc.rig.rightKneePivot.rotation.x = npc.limping
          ? 0.26
          : Math.max(0.06, -c * amp + 0.12);
        if (npc.state === 'patrol' || npc.state === 'witness' || npc.state === 'flee') {
          npc.rig.leftArmPivot.rotation.x = -s * amp * 0.55;
          npc.rig.rightArmPivot.rotation.x = s * amp * 0.55;
        }
        if (npc.limping) npc.rig.bodyPivot.rotation.z = s * 0.12;
      } else {
        npc.rig.bodyPivot.rotation.z = 0;
      }
    }
  }

  private updateLasso(dt: number) {
    if (!this.lassoTarget) return;
    const npc = this.lassoTarget;
    if (npc.state === 'dead') {
      this.releaseLasso();
      return;
    }

    const p = this.getPlayerPos();
    const targetBody = npc.ragdoll ? npc.ragdoll.torsoBody : npc.body;
    const t = targetBody.translation();
    const dx = p.x - t.x;
    const dy = p.y - t.y;
    const dz = p.z - t.z;
    const dist = Math.hypot(dx, dz);

    // Apply spring-damper pull directly onto the articulated ragdoll torso!
    const restLen = 3.0;
    if (dist > restLen) {
      const pull = Math.min(260, (dist - restLen) * 58);
      targetBody.wakeUp();
      targetBody.applyImpulse(
        {
          x: (dx / dist) * pull * dt * 11,
          y: Math.max(0, dy * 10 + 18) * dt * 5,
          z: (dz / dist) * pull * dt * 11,
        },
        true,
      );
    }

    // Draw sagging catenary hemp rope
    const pts = this.lassoPositions;
    const segs = 19;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const rx = THREE.MathUtils.lerp(p.x, t.x, u);
      const rz = THREE.MathUtils.lerp(p.z, t.z, u);
      const sag = Math.sin(u * Math.PI) * Math.min(1.6, dist * 0.12);
      const ry = THREE.MathUtils.lerp(p.y + 0.65, t.y + 0.35, u) - sag;
      pts[i * 3] = rx;
      pts[i * 3 + 1] = ry;
      pts[i * 3 + 2] = rz;
    }
    this.lassoLine.geometry.attributes.position.needsUpdate = true;
  }

  private syncDynamicProps(dt: number) {
    for (let i = this.props.length - 1; i >= 0; i--) {
      const p = this.props[i];
      const t = p.body.translation();
      const r = p.body.rotation();
      p.mesh.position.set(t.x, t.y, t.z);
      p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      if (p.life !== undefined) {
        p.life -= dt;
        if (p.life <= 0) {
          this.scene.remove(p.mesh);
          this.rapierWorld.removeRigidBody(p.body);
          this.props.splice(i, 1);
        }
      }
    }
  }

  private updateEnvironment(dt: number) {
    if (this.windmillBlades) {
      this.windmillBlades.rotation.z -= dt * 0.55;
    }
    if (this.campfireLight) {
      this.campfireLight.intensity = 8.5 + Math.sin(this.elapsed * 11) * 2.2 + Math.cos(this.elapsed * 17) * 1.1;
    }
    for (let i = 0; i < this.campfireFlames.length; i++) {
      const f = this.campfireFlames[i];
      f.scale.y = 0.8 + Math.sin(this.elapsed * 14 + i * 2) * 0.25;
    }
  }

  private updateParticlesAndTracers(dt: number) {
    for (let i = 0; i < this.particlePool.length; i++) {
      const pt = this.particlePool[i];
      if (!pt.active) continue;
      pt.life -= dt;
      if (pt.life <= 0) {
        pt.active = false;
        pt.mesh.visible = false;
        continue;
      }
      pt.vel.y -= pt.gravity * dt;
      pt.mesh.position.addScaledVector(pt.vel, dt);
      const s = 1 + pt.grow * dt;
      pt.mesh.scale.multiplyScalar(s);
      (pt.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(
        0,
        (pt.life / pt.maxLife) * pt.baseOpacity,
      );
    }

    // Step pooled bouncing voxel gore & wood splinter cubes
    for (let i = 0; i < this.voxelPool.length; i++) {
      const v = this.voxelPool[i];
      if (!v.active) continue;
      v.life -= dt;
      if (v.life <= 0) {
        v.active = false;
        v.mesh.visible = false;
        continue;
      }
      v.vel.y -= 19.62 * dt;
      v.mesh.position.addScaledVector(v.vel, dt);
      v.mesh.rotation.x += v.rotVel.x * dt;
      v.mesh.rotation.y += v.rotVel.y * dt;
      v.mesh.rotation.z += v.rotVel.z * dt;
      const gy = groundHeightAt(v.mesh.position.x, v.mesh.position.z) + v.size * 0.5;
      if (v.mesh.position.y < gy) {
        v.mesh.position.y = gy;
        v.vel.y = Math.abs(v.vel.y) * 0.28;
        v.vel.x *= 0.58;
        v.vel.z *= 0.58;
        v.rotVel.multiplyScalar(0.5);
        if (v.isBlood && v.bounces === 0 && Math.random() < 0.45) {
          this.spawnGroundSplatter(v.mesh.position.x, v.mesh.position.z, 0.22 + Math.random() * 0.22);
        }
        v.bounces++;
      }
      // Shrink out smoothly in the final 0.8s
      if (v.life < 0.8) {
        const s = v.size * (v.life / 0.8);
        v.mesh.scale.setScalar(Math.max(0.001, s));
      }
    }

    // Expire pooled ground blood splatters
    for (let i = 0; i < this.splatterPool.length; i++) {
      const s = this.splatterPool[i];
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        s.mesh.visible = false;
      }
    }

    // Step pooled spinning brass casings, shotgun hulls, and dropped magazines
    for (let i = 0; i < this.casingPool.length; i++) {
      const c = this.casingPool[i];
      if (!c.active) continue;
      c.life -= dt;
      if (c.life <= 0) {
        c.active = false;
        c.mesh.visible = false;
        continue;
      }
      c.vel.y -= 19.62 * dt;
      c.mesh.position.addScaledVector(c.vel, dt);
      c.mesh.rotation.x += c.rotVel.x * dt;
      c.mesh.rotation.y += c.rotVel.y * dt;
      c.mesh.rotation.z += c.rotVel.z * dt;
      const gy = groundHeightAt(c.mesh.position.x, c.mesh.position.z) + (c.isMag ? 0.04 : 0.015);
      if (c.mesh.position.y < gy) {
        c.mesh.position.y = gy;
        if (Math.abs(c.vel.y) > 0.7 && c.bounces < 3) {
          c.vel.y = Math.abs(c.vel.y) * (c.isMag ? 0.25 : 0.42);
          c.vel.x *= 0.55;
          c.vel.z *= 0.55;
          c.rotVel.multiplyScalar(0.52);
          if (!c.isMag) this.audio.playShellCasing();
          c.bounces++;
        } else {
          c.vel.set(0, 0, 0);
          c.rotVel.set(0, 0, 0);
        }
      }
      if (c.life < 0.6) {
        c.mesh.scale.multiplyScalar(0.92);
      }
    }

    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.life -= dt;
      if (tr.life <= 0) {
        this.scene.remove(tr.line);
        tr.line.geometry.dispose();
        (tr.line.material as THREE.Material).dispose();
        this.tracers.splice(i, 1);
      }
    }
  }

  private updateCamera(rawDt: number) {
    if (!this.started) {
      if (this.customizeOpen && this.playerRig) {
        // Close-up live 3D player showcase while customizing on start screen
        const p = this.playerRig.root.position;
        this.playerRig.root.rotation.y += rawDt * 0.45;
        this.camera.position.set(p.x + 2.2, p.y + 1.55, p.z + 3.4);
        this.camera.lookAt(p.x + 0.55, p.y + 1.15, p.z);
        return;
      }
      const cx = Math.sin(this.cameraYaw) * 28;
      const cz = Math.cos(this.cameraYaw) * 28 - 4;
      this.camera.position.set(cx, groundHeightAt(cx, cz) + 9.5, cz);
      this.camera.lookAt(0, 2.5, -4);
      return;
    }

    if (this.playerDead) {
      // Iconic GTA 4 death camera: slowly pulls upward & orbits the tumbling ragdoll!
      const p = this.getPlayerPos();
      const dist = 4.2 + this.deathFade * 4.5;
      const height = 2.0 + this.deathFade * 4.2;
      _camTarget.set(p.x, p.y + 0.4, p.z);
      const dx = p.x + Math.sin(this.deathOrbitAngle) * dist;
      const dz = p.z + Math.cos(this.deathOrbitAngle) * dist;
      const dy = Math.max(groundHeightAt(dx, dz) + 1.0, p.y + height);
      _desiredCamPos.set(dx, dy, dz);
      this.camera.position.lerp(_desiredCamPos, 1 - Math.exp(-rawDt * 5));
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 52, 4, rawDt);
      this.camera.updateProjectionMatrix();
      this.camera.lookAt(_camTarget);
      return;
    }

    const p = this.getPlayerPos();
    const inSedan = this.activeVehicle?.kind === 'sedan';
    const inVehicle = !!this.activeVehicle;
    const targetDist = this.isAiming ? 2.6 : inSedan ? 8.6 : inVehicle ? 6.8 : 5.4;
    const targetHeight = this.isAiming ? 1.55 : inSedan ? 3.2 : inVehicle ? 2.6 : 2.15;
    const sideOffset = this.isAiming ? 0.95 : inVehicle ? 0 : 0.45;

    _camTarget.set(
      p.x + Math.cos(this.cameraYaw) * sideOffset,
      p.y + (inSedan ? 1.2 : inVehicle ? 1.1 : 1.0),
      p.z - Math.sin(this.cameraYaw) * sideOffset,
    );

    const horiz = Math.cos(this.cameraPitch) * targetDist;
    const desiredX = _camTarget.x + Math.sin(this.cameraYaw) * horiz;
    const desiredZ = _camTarget.z + Math.cos(this.cameraYaw) * horiz;
    const terrainFloor = groundHeightAt(desiredX, desiredZ) + 0.8;
    const desiredY = Math.max(terrainFloor, _camTarget.y + Math.sin(this.cameraPitch) * targetDist + targetHeight * 0.25);

    _desiredCamPos.set(desiredX, desiredY, desiredZ);
    this.camera.position.lerp(_desiredCamPos, 1 - Math.exp(-rawDt * 14));

    // Camera FOV widening at high vehicle speed / tighten on aim + crisp firing FOV punch!
    const vehSpeed = this.activeVehicle ? Math.abs(this.activeVehicle.speed) : 0;
    const baseFov = this.isAiming ? 44 : inVehicle ? Math.min(76, 60 + Math.max(0, vehSpeed - 8) * 0.55) : 60;
    const targetFov = baseFov + this.fovPunch;
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 11, rawDt);
    this.camera.updateProjectionMatrix();

    if (this.shakeIntensity > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
    }

    // Apply snappy camera recoil kick (pitch up + horizontal flick) smoothly
    _camTarget.y += Math.tan(this.camRecoilPitch) * targetDist * 0.9;
    _camTarget.x += Math.cos(this.cameraYaw) * this.camRecoilYaw * targetDist;
    _camTarget.z -= Math.sin(this.cameraYaw) * this.camRecoilYaw * targetDist;

    this.camera.lookAt(_camTarget);
    void _quat;
  }

  private hitsBuilding(x: number, z: number, pad: number): boolean {
    for (const b of this.buildingColliders) {
      if (
        x > b.cx - b.hx - pad &&
        x < b.cx + b.hx + pad &&
        z > b.cz - b.hz - pad &&
        z < b.cz + b.hz + pad
      ) {
        return true;
      }
    }
    return false;
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (d < -Math.PI) d += Math.PI * 2;
    return a + d * Math.min(1, t);
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.playerRagdoll?.restore();
    this.playerRagdoll = null;
    for (const npc of this.npcs) {
      npc.ragdoll?.restore();
      npc.ragdoll = null;
      if (npc.rig.voxelSet) {
        for (const vp of npc.rig.voxelSet.all) vp.dispose();
      }
    }
    for (const v of this.vehicles) {
      try {
        this.rapierWorld?.removeVehicleController(v.controller);
      } catch {
        // Ignore already-freed controllers
      }
    }
    this.cleanupListeners();
    this.particleGeo?.dispose();
    this.voxelGeo?.dispose();
    this.splatterGeo?.dispose();
    this.splatterMat?.dispose();
    for (const pt of this.particlePool) {
      (pt.mesh.material as THREE.Material).dispose();
    }
    for (const v of this.voxelPool) {
      (v.mesh.material as THREE.Material).dispose();
    }
    this.particlePool.length = 0;
    this.voxelPool.length = 0;
    this.splatterPool.length = 0;
    for (const c of this.casingPool) {
      this.scene.remove(c.mesh);
      (c.mesh.material as THREE.Material).dispose();
    }
    this.casingPool.length = 0;
    this.bloodSystem?.dispose();
    this.audio.dispose();
    this.textures?.dispose();
    this.renderer?.dispose();
  }
}
