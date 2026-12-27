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
import {
  buildHumanoidRig,
  buildHorseRig,
  buildFrontierBuilding,
  buildWaterTower,
  buildWindmill,
  buildCoveredWagon,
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
  type BuildingColliderDef,
} from './models';
import { NPC_PROFILES, pickLine, type NpcProfile } from './npcData';
import type {
  ActiveWeapon,
  GameHudState,
  HitZone,
  HudNotification,
  InteractionAction,
  MinimapBlip,
  NpcState,
  SpeechBubbleView,
  TargetNpcHud,
  TimeOfDayPreset,
} from './types';

interface DynamicProp {
  mesh: THREE.Object3D;
  body: RAPIER.RigidBody;
  kind: 'crate' | 'barrel' | 'tnt' | 'hay' | 'hat' | 'gun' | 'debris';
  exploded?: boolean;
  life?: number;
}

interface ActiveDynamite {
  mesh: THREE.Group;
  body: RAPIER.RigidBody;
  fuse: number;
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

const PLAYER_PROFILE: NpcProfile = {
  name: 'The Drifter',
  role: 'drifter',
  coatColor: 0x3b2a1e,
  shirtColor: 0xddd1b8,
  pantsColor: 0x262d38,
  hatColor: 0x2d2119,
  skinColor: 0xd4a07a,
  bandanaColor: 0x8b2c20,
  hasMustache: true,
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
  private playerRig!: HumanoidRig;
  private horseRig!: HorseRig;
  private horsePos = new THREE.Vector3(-4.5, 0, 4.2);
  private horseYaw = Math.PI * 0.15;
  private horseSpeed = 0;
  private horseWalkCycle = 0;
  private horseWhistleTarget = false;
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
  private weaponAmmo: Record<'revolver' | 'shotgun' | 'repeater', number> = {
    revolver: 15,
    shotgun: 6,
    repeater: 30,
  };
  private readonly weaponMaxAmmo: Record<'revolver' | 'shotgun' | 'repeater', number> = {
    revolver: 15,
    shotgun: 6,
    repeater: 30,
  };
  private reloading = false;
  private reloadTimer = 0;
  private fireCooldown = 0;
  private dynamiteCount = 8;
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
  private activeDynamites: ActiveDynamite[] = [];
  private particlePool: ParticleItem[] = [];
  private voxelPool: VoxelGoreItem[] = [];
  private splatterPool: GroundSplatterItem[] = [];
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
  private dynamiteLight!: THREE.PointLight;
  private dynamiteStickGeo!: THREE.SphereGeometry;
  private dynamiteStickMat!: THREE.MeshStandardMaterial;
  private dynamiteSparkGeo!: THREE.SphereGeometry;
  private dynamiteSparkMat!: THREE.MeshBasicMaterial;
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
    const hDist = Math.hypot(this.horsePos.x - pPos.x, this.horsePos.z - pPos.z);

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
      dynamiteCount: this.dynamiteCount,
      money: this.money,
      honor: Math.round(this.honor),
      wantedLevel: this.wantedLevel,
      bounty: this.bounty,
      witnessActive: !!this.witnessNpc && this.witnessNpc.state === 'witness',
      witnessProgress: this.witnessProgress,
      witnessLabel: this.witnessNpc ? `${this.witnessNpc.profile.name.split(' ')[0]} reporting crime` : '',
      ridingHorse: this.ridingHorse,
      nearHorse: !this.ridingHorse && hDist < 4.5,
      activeWeapon: this.activeWeapon,
      playerX: pPos.x,
      playerZ: pPos.z,
      playerYaw: this.cameraYaw,
      regionName: getRegionName(pPos.x, pPos.z),
      speed: this.ridingHorse ? Math.abs(Math.round(this.horseSpeed * 2.2)) : 0,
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

    // Pre-allocate single persistent frag grenade light + shared body/LED/particle resources
    // Prevents WebGL PBR shader recompilation and GC lag spikes on throw/detonation
    this.dynamiteLight = new THREE.PointLight(0xff4422, 0, 8, 2);
    this.scene.add(this.dynamiteLight);
    this.dynamiteStickGeo = new THREE.SphereGeometry(0.145, 10, 8);
    this.dynamiteStickMat = new THREE.MeshStandardMaterial({ color: 0x4b5838, roughness: 0.62, metalness: 0.25 });
    this.dynamiteSparkGeo = new THREE.SphereGeometry(0.04, 6, 6);
    this.dynamiteSparkMat = new THREE.MeshBasicMaterial({ color: 0xff3b2f });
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
      const mat = new THREE.MeshStandardMaterial({ color: 0xb81616, roughness: 0.65 });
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

    // Pre-allocated pooled flat voxel blood splatter tiles on the ground
    this.splatterGeo = new THREE.BoxGeometry(1, 0.025, 1);
    this.splatterMat = new THREE.MeshStandardMaterial({ color: 0x700c0c, roughness: 0.55 });
    for (let i = 0; i < 42; i++) {
      const mesh = new THREE.Mesh(this.splatterGeo, this.splatterMat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.splatterPool.push({ active: false, mesh, life: 0 });
    }

    // Initialize Rapier3D WASM
    await RAPIER.init();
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
      const hp = buildHitchingPost(lx, groundHeightAt(lx, lz), lz, 0, this.textures);
      this.scene.add(hp);
    }

    // Parked modern sedans & cruisers across Downtown, Plaza, and Boulevards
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
      const wy = groundHeightAt(wx, wz);
      this.scene.add(buildCoveredWagon(wx, wy, wz, rot, this.textures));
      this.addStaticBoxCollider(wx, wy + 1.0, wz, 1.25, 1.0, 2.0);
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

    // Burn barrels in the Industrial Freight Yard & Westside Park edge
    const barrelEast = buildCampfire(86, groundHeightAt(86, -26), -26);
    this.scene.add(barrelEast.group);
    this.campfireLight = barrelEast.light;
    this.campfireFlames = barrelEast.flames;

    const parkBarrel = buildCampfire(-78, groundHeightAt(-78, 52), 52);
    this.scene.add(parkBarrel.group);
    this.campfireFlames.push(...parkBarrel.flames);

    // Urban leafy street trees & Westside Park forest (zero cacti!)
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

  private spawnPlayer() {
    this.playerRig = buildHumanoidRig(PLAYER_PROFILE, this.textures.contactShadow, -1, true);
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
    this.rapierWorld.createCollider(col, this.playerBody);
  }

  private spawnHorse() {
    this.horseRig = buildHorseRig(this.textures.contactShadow);
    this.horsePos.set(-4.2, groundHeightAt(-4.2, 12.5), 12.5);
    this.horseRig.root.position.copy(this.horsePos);
    this.horseRig.root.rotation.y = this.horseYaw;
    this.scene.add(this.horseRig.root);
  }

  private spawnWorldProps() {
    const propPlacements: { x: number; z: number; kind: DynamicProp['kind']; stacked?: number }[] = [
      // Saloon porch & street clutter
      { x: -7.5, z: -12, kind: 'barrel' },
      { x: -6.8, z: -11.1, kind: 'barrel' },
      { x: -7.2, z: -9.8, kind: 'crate', stacked: 2 },
      { x: -6.6, z: -13.4, kind: 'tnt' },
      // Bank & General store
      { x: 7.4, z: -11.8, kind: 'crate', stacked: 2 },
      { x: 6.7, z: -9.2, kind: 'barrel' },
      { x: 7.2, z: -7.8, kind: 'tnt' },
      { x: 7.5, z: 4.5, kind: 'hay', stacked: 2 },
      { x: -7.5, z: 3.0, kind: 'hay' },
      { x: -7.1, z: 12.2, kind: 'crate', stacked: 2 },
      { x: 6.9, z: 13.5, kind: 'barrel' },
      { x: 5.5, z: 14.2, kind: 'tnt' },
      // Explosive pyramid in street side for sandbox fun
      { x: 4.5, z: -18, kind: 'tnt' },
      { x: 5.6, z: -18, kind: 'barrel' },
      { x: 5.0, z: -17.1, kind: 'crate' },
      // Outlaw camp east
      { x: 82.5, z: -24, kind: 'tnt' },
      { x: 89.2, z: -27, kind: 'barrel' },
      { x: 87.5, z: -23.5, kind: 'crate', stacked: 2 },
      { x: 83.2, z: -29.2, kind: 'hay' },
      // Oasis camp
      { x: -75.5, z: 54, kind: 'crate' },
      { x: -76.8, z: 52.2, kind: 'barrel' },
      { x: -80.2, z: 51.5, kind: 'tnt' },
    ];

    for (const p of propPlacements) {
      const layers = p.stacked ?? 1;
      for (let s = 0; s < layers; s++) {
        this.spawnSingleProp(p.x + s * 0.08, p.z, p.kind, s);
      }
    }
  }

  private spawnSingleProp(x: number, z: number, kind: DynamicProp['kind'], stackIdx = 0) {
    const baseY = groundHeightAt(x, z);
    let mesh: THREE.Mesh;
    let colDesc: RAPIER.ColliderDesc;
    let yOff = 0.5;
    let mass = 16;

    if (kind === 'crate') {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.95, 0.95), new THREE.MeshStandardMaterial({ map: this.textures.crateAlbedo, roughness: 0.84 }));
      colDesc = RAPIER.ColliderDesc.cuboid(0.475, 0.475, 0.475);
      yOff = 0.48;
      mass = 18;
    } else if (kind === 'barrel' || kind === 'tnt') {
      const mat = new THREE.MeshStandardMaterial({
        map: kind === 'tnt' ? this.textures.dynamiteAlbedo : this.textures.barrelAlbedo,
        roughness: kind === 'tnt' ? 0.62 : 0.78,
      });
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.43, 1.05, 12), mat);
      colDesc = RAPIER.ColliderDesc.cylinder(0.525, 0.41);
      yOff = 0.53;
      mass = kind === 'tnt' ? 14 : 22;
    } else {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.7, 0.82), new THREE.MeshStandardMaterial({ color: 0x6b7068, roughness: 0.88, metalness: 0.1 }));
      colDesc = RAPIER.ColliderDesc.cuboid(0.65, 0.35, 0.41);
      yOff = 0.35;
      mass = 12;
    }

    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { propIndex: this.props.length };
    this.scene.add(mesh);

    const body = this.rapierWorld.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, baseY + yOff + stackIdx * 0.98, z)
        .setLinearDamping(0.3)
        .setAngularDamping(0.45),
    );
    colDesc.setFriction(0.7).setRestitution(0.22).setMass(mass);
    this.rapierWorld.createCollider(colDesc, body);

    const prop: DynamicProp = { mesh, body, kind };
    mesh.userData.propRef = prop;
    this.props.push(prop);
    this.hitMeshes.push(mesh);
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
    this.activeWeapon = w;
    this.reloading = false;
    if (w !== 'lasso') {
      this.releaseLasso();
    }
    if (w === 'revolver' || w === 'shotgun' || w === 'repeater') {
      this.ammo = this.weaponAmmo[w];
      this.maxAmmo = this.weaponMaxAmmo[w];
    }
    this.playerRig.revolver.visible = w === 'revolver';
    this.playerRig.shotgun.visible = w === 'shotgun';
    this.playerRig.repeater.visible = w === 'repeater';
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
    if (!this.ridingHorse) {
      this.horseWhistleTarget = true;
      this.pushNotif('Called your ATV', 'info');
    }
  }

  public toggleMountHorse() {
    if (this.ridingHorse) {
      this.ridingHorse = false;
      const sideX = this.horsePos.x + Math.cos(this.horseYaw) * 1.4;
      const sideZ = this.horsePos.z - Math.sin(this.horseYaw) * 1.4;
      this.playerBody.setTranslation({ x: sideX, y: groundHeightAt(sideX, sideZ) + 1.0, z: sideZ }, true);
      this.playerRig.root.visible = true;
      this.pushNotif('Exited ATV', 'info');
    } else {
      const p = this.getPlayerPos();
      if (Math.hypot(this.horsePos.x - p.x, this.horsePos.z - p.z) < 4.8) {
        this.ridingHorse = true;
        this.horseWhistleTarget = false;
        this.playerYaw = this.horseYaw;
        this.pushNotif('Riding ATV · Hold Shift to boost', 'info');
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
    this.weaponAmmo.shotgun = this.weaponMaxAmmo.shotgun;
    this.weaponAmmo.repeater = this.weaponMaxAmmo.repeater;
    if (this.activeWeapon === 'revolver' || this.activeWeapon === 'shotgun' || this.activeWeapon === 'repeater') {
      this.ammo = this.weaponAmmo[this.activeWeapon];
      this.maxAmmo = this.weaponMaxAmmo[this.activeWeapon];
    }
    this.reloading = false;
    this.dynamiteCount = 8;
    for (const v of this.voxelPool) {
      v.active = false;
      v.mesh.visible = false;
    }
    for (const s of this.splatterPool) {
      s.active = false;
      s.mesh.visible = false;
    }
    this.wantedLevel = 0;
    this.bounty = 0;
    this.honor = 15;
    this.playerDead = false;
    this.ridingHorse = false;
    if (this.playerRagdoll) {
      this.playerRagdoll.restore();
      this.playerRagdoll = null;
      this.playerBody.setEnabled(true);
    }
    this.releaseLasso();
    this.witnessNpc = null;
    this.witnessProgress = 0;

    this.playerBody.setTranslation({ x: 0, y: groundHeightAt(0, 18) + 1.1, z: 18 }, true);
    this.playerBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.prevPlayerVy = 0;
    this.playerWasGrounded = true;
    this.hasPlayerPrevVel = false;
    this.playerImpactAccum = 0;
    this.playerImpactCooldown = 0;
    this.cameraYaw = Math.PI;
    this.playerYaw = Math.PI;
    this.horsePos.set(-4.2, groundHeightAt(-4.2, 12.5), 12.5);
    this.horseSpeed = 0;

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

    // Clear temporary hats/guns and reset TNT
    this.props = this.props.filter((p) => {
      if (p.kind === 'hat' || p.kind === 'gun' || p.kind === 'debris') {
        this.scene.remove(p.mesh);
        this.rapierWorld.removeRigidBody(p.body);
        return false;
      }
      if (p.kind === 'tnt') {
        p.exploded = false;
        p.mesh.visible = true;
      }
      return true;
    });

    this.pushNotif('World reset · Everyone is back in Red Mesa Downtown', 'info');
    this.emitHud('');
  }

  public triggerAction(action: InteractionAction) {
    this.audio.unlock();
    if (!this.started || this.playerDead) return;
    if (action === 'dynamite') {
      this.throwDynamite();
      return;
    }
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

    // Real Rapier3D dynamic ragdoll launch!
    this.enterRagdoll(npc, nx * 580, 290, nz * 580, 3.6);
    npc.health -= 12;
    npc.disposition = Math.max(-100, npc.disposition - 45);
    this.spawnDustBurst(nt.x, nt.y, nt.z, 9);

    if (Math.random() < 0.65 && npc.hasHat) {
      this.popNpcHat(npc, nx * 3.5, 4.8, nz * 3.5);
      this.speak(npc, pickLine('hat_knocked'), 'hostile', 3.4);
    } else {
      this.speak(npc, pickLine('shove'), 'hostile', 3.2);
    }

    this.adjustHonor(-5, 'Reputation Down · Assault');
    this.audio.playScream('pain', 0.48);
    this.alertNearbyNpcs(nt.x, nt.z, 'assault', npc);

    if (npc.health <= 0) {
      this.killNpc(npc);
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
    this.adjustHonor(-6, 'Reputation Down · Grappled Citizen');
    const t = npc.body.translation();
    this.alertNearbyNpcs(t.x, t.z, 'assault', npc);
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
      this.playerRig.contactShadow.visible = true;
      this.pushNotif('Back on your feet', 'info');
    } else {
      const fwdX = -Math.sin(this.cameraYaw);
      const fwdZ = -Math.cos(this.cameraYaw);
      const launchSpeed = this.ridingHorse ? Math.max(8, Math.abs(this.horseSpeed)) : 6.5;
      if (this.ridingHorse) {
        this.ridingHorse = false;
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

  private activateNpcRagdoll(npc: NpcEntity, zone: HitZone | 'blast' = 'torso') {
    if (npc.ragdoll) {
      npc.ragdoll.setHitZone(zone);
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
  ) {
    if (npc.state === 'dead') return;
    npc.prevState = npc.state;
    npc.state = 'ragdoll';
    npc.ragdollTimer = duration;
    const rd = this.activateNpcRagdoll(npc, zone);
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

  private killNpc(npc: NpcEntity) {
    npc.state = 'dead';
    npc.health = 0;
    this.activateNpcRagdoll(npc);
    if (this.lassoTarget === npc) this.releaseLasso();
    if (this.witnessNpc === npc) {
      this.witnessNpc = null;
      this.witnessProgress = 0;
      this.pushNotif('Witness silenced · Crime prevented', 'clear');
    }
    this.speak(npc, pickLine('dead'), 'panic', 0.8);
    if (npc.profile.role === 'outlaw') {
      this.money += 18;
      this.adjustHonor(10, 'Reputation Up · Hostile Eliminated (+$18)');
    } else {
      this.adjustHonor(-18, 'Reputation Down · Murder');
    }
    this.audio.playScream('horror', 0.56);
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

  private fireGun(kind: 'revolver' | 'shotgun' | 'repeater') {
    if (this.reloading || this.fireCooldown > 0 || this.playerDead) return;
    if (this.weaponAmmo[kind] <= 0) {
      this.startReload();
      return;
    }

    this.weaponAmmo[kind]--;
    this.ammo = this.weaponAmmo[kind];
    this.maxAmmo = this.weaponMaxAmmo[kind];

    if (kind === 'shotgun') {
      this.fireCooldown = 0.56;
      this.audio.playShotgun();
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.65);
      this.muzzleFlashTimer = 0.1;
    } else if (kind === 'repeater') {
      this.fireCooldown = 0.105;
      this.audio.playRepeater();
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.16);
      this.muzzleFlashTimer = 0.04;
    } else {
      this.fireCooldown = 0.16;
      this.audio.playGunshot(false);
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.22);
      this.muzzleFlashTimer = 0.05;
    }

    this.swingPlayerArm(true);

    const p = this.getPlayerPos();
    const aimOrigin = _v1.copy(this.camera.position);
    const baseDir = _v2.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();

    this.muzzleLight.position.set(p.x, p.y + 1.1, p.z).addScaledVector(baseDir, 1.2);
    this.muzzleLight.intensity = kind === 'shotgun' ? 24 : 11;

    const pellets = kind === 'shotgun' ? 8 : 1;
    const spread = kind === 'shotgun' ? 0.085 : kind === 'repeater' ? 0.006 : 0.008;
    const range = kind === 'shotgun' ? 36 : kind === 'repeater' ? 165 : 120;
    const propForce = kind === 'shotgun' ? 260 : kind === 'repeater' ? 185 : 155;
    const hitNpcDmgScale = kind === 'shotgun' ? 0.55 : kind === 'repeater' ? 1.1 : 0.95;
    const knockScale = kind === 'shotgun' ? 0.52 : kind === 'repeater' ? 1.05 : 0.95;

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

        const propRef = obj.userData?.propRef as DynamicProp | undefined;
        if (propRef) {
          if (propRef.kind === 'tnt' && !propRef.exploded) {
            this.triggerExplosion(
              propRef.body.translation().x,
              propRef.body.translation().y,
              propRef.body.translation().z,
            );
            propRef.exploded = true;
            propRef.mesh.visible = false;
          } else {
            propRef.body.wakeUp();
            propRef.body.applyImpulseAtPoint(
              { x: dir.x * propForce, y: dir.y * propForce + 55, z: dir.z * propForce },
              { x: hit.point.x, y: hit.point.y, z: hit.point.z },
              true,
            );
            this.spawnDustBurst(hit.point.x, hit.point.y, hit.point.z, kind === 'shotgun' ? 3 : 5);
            this.spawnVoxelBurst(hit.point.x, hit.point.y, hit.point.z, dir, kind === 'shotgun' ? 2 : 5, 'wood');
          }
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
              kind === 'repeater',
              voxelKey,
            );
          }
        }
      }

      const tracerStartX = p.x + baseDir.x * 0.9;
      const tracerStartY = p.y + 0.9 + baseDir.y * 0.9;
      const tracerStartZ = p.z + baseDir.z * 0.9;
      const tGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(tracerStartX, tracerStartY, tracerStartZ),
        endPoint.clone(),
      ]);
      const tMat = new THREE.LineBasicMaterial({
        color: kind === 'shotgun' ? 0xffbb55 : kind === 'repeater' ? 0xfff0b8 : 0xffdf99,
        transparent: true,
        opacity: kind === 'shotgun' ? 0.72 : 0.9,
      });
      const line = new THREE.Line(tGeo, tMat);
      this.scene.add(line);
      this.tracers.push({ line, life: kind === 'shotgun' ? 0.065 : 0.085 });
    }

    this.alertNearbyNpcs(p.x, p.z, 'gunshot');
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

    // Extra wet crimson droplet cubes spray out from every carved wound
    const droplets = Math.min(4, Math.max(1, Math.ceil(carved * 0.45)));
    for (let i = 0; i < droplets; i++) {
      this.spawnColoredVoxel(
        hitPoint.x,
        hitPoint.y,
        hitPoint.z,
        dir,
        Math.random() < 0.5 ? 0xb81616 : 0x720e12,
        true,
        0.042 + Math.random() * 0.025,
      );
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
      const colorHex = isWood ? 0x8f5b2e : isBone ? 0xe8e0cb : isFlesh ? 0x6c0f0f : 0xb81616;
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
    this.spawnDustBurst(point.x, point.y, point.z, isShotgun ? 3 : 6, 0xb83828);
    // Real volumetric 3D crater carving into NPC voxel layers (skin/cloth -> meat/brain -> bone/skull)!
    const carveRadius = isShotgun ? 0.15 : isRepeater ? 0.135 : 0.115;
    const breakBone = isShotgun || isRepeater || zone === 'head';
    const maxCarve = isShotgun ? 9 : isRepeater ? 14 : 10;
    this.carveNpcVoxel(npc, zone, point, dir, carveRadius, breakBone, maxCarve, voxelKey);

    const isDead = npc.state === 'dead';
    if (isDead) {
      const rd = this.activateNpcRagdoll(npc);
      rd.applyImpulseToZone(zone, dir.x * 290 * knockScale, 120 * knockScale, dir.z * 290 * knockScale);
      if (isShotgun && Math.random() < 0.35) this.spawnGroundSplatter(point.x, point.z, 0.6);
      return;
    }

    npc.disposition = -100;

    if (zone === 'head') {
      this.popNpcHat(npc, dir.x * 7 + (Math.random() - 0.5) * 3, 6.2, dir.z * 7 + (Math.random() - 0.5) * 3);
      npc.health -= Math.round(110 * dmgScale);
      this.enterRagdoll(npc, dir.x * 680 * knockScale, 260 * knockScale, dir.z * 680 * knockScale, 5.0, 'head');
      if (!isShotgun || Math.random() < 0.45) this.spawnGroundSplatter(point.x, point.z, isShotgun ? 0.78 : 0.55);
    } else if (zone === 'arm') {
      npc.health -= Math.round(28 * dmgScale);
      this.disarmNpc(npc);
      this.audio.playScream('pain', 0.5);
      this.speak(npc, pickLine('shoot_arm'), 'panic', 3.4);
      this.enterRagdoll(npc, dir.x * 360 * knockScale, 140 * knockScale, dir.z * 360 * knockScale, 2.4, 'arm');
    } else if (zone === 'leg') {
      npc.health -= Math.round(26 * dmgScale);
      npc.limping = true;
      this.audio.playScream('pain', 0.5);
      this.speak(npc, pickLine('shoot_leg'), 'panic', 3.4);
      this.enterRagdoll(npc, dir.x * 320 * knockScale, 110 * knockScale, dir.z * 320 * knockScale, 2.6, 'leg');
    } else {
      npc.health -= Math.round(48 * dmgScale);
      this.audio.playScream('pain', 0.45);
      this.enterRagdoll(npc, dir.x * 540 * knockScale, 210 * knockScale, dir.z * 540 * knockScale, 3.2, 'torso');
      this.speak(npc, pickLine('shove'), 'hostile', 2.8);
    }

    if (npc.health <= 0) {
      this.killNpc(npc);
      this.spawnGroundSplatter(point.x, point.z, isShotgun ? 0.95 : 0.65);
    } else {
      this.alertNearbyNpcs(point.x, point.z, 'gunshot', npc);
    }
  }

  private startReload() {
    const k = this.activeWeapon;
    if (k !== 'revolver' && k !== 'shotgun' && k !== 'repeater') return;
    if (this.reloading || this.weaponAmmo[k] >= this.weaponMaxAmmo[k]) return;
    this.reloading = true;
    this.reloadTimer = k === 'shotgun' ? 1.35 : k === 'repeater' ? 1.25 : 1.05;
    this.audio.playReload();
  }

  private throwDynamite() {
    if (this.dynamiteCount <= 0 || this.playerDead) return;
    this.dynamiteCount--;
    this.swingPlayerArm(true);

    const g = new THREE.Group();
    const bodyMesh = new THREE.Mesh(this.dynamiteStickGeo, this.dynamiteStickMat);
    g.add(bodyMesh);

    // Compact dark metallic spoon/collar on top of M67 frag grenade
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.065, 0.09, 8),
      new THREE.MeshStandardMaterial({ color: 0x25282c, metalness: 0.78, roughness: 0.35 }),
    );
    cap.position.y = 0.14;
    g.add(cap);

    const led = new THREE.Mesh(this.dynamiteSparkGeo, this.dynamiteSparkMat);
    led.position.set(0, 0.2, 0);
    g.add(led);
    this.scene.add(g);

    const aimDir = _v1.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const p = this.getPlayerPos();
    const body = this.rapierWorld.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(p.x + aimDir.x * 1.1, p.y + 1.1, p.z + aimDir.z * 1.1)
        .setLinvel(aimDir.x * 18, aimDir.y * 14 + 6.5, aimDir.z * 18)
        .setAngvel({ x: 8, y: 4, z: 10 }),
    );
    this.rapierWorld.createCollider(
      RAPIER.ColliderDesc.ball(0.18).setRestitution(0.32).setFriction(0.6).setMass(1.5),
      body,
    );

    this.activeDynamites.push({ mesh: g, body, fuse: 2.2 });
    this.pushNotif('Frag grenade out!', 'info');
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
      if (prop.exploded) continue;
      const t = prop.body.translation();
      const dx = t.x - x;
      const dy = t.y - y;
      const dz = t.z - z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < blastRadius && dist > 0.01) {
        if (prop.kind === 'tnt' && dist < 8.5) {
          prop.exploded = true;
          prop.mesh.visible = false;
          setTimeout(() => {
            if (!this.disposed) this.triggerExplosion(t.x, t.y, t.z);
          }, 180);
          continue;
        }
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

  private damagePlayer(amount: number) {
    if (this.playerDead || amount <= 0) return;
    this.health = Math.max(0, this.health - amount);
    this.damageFlash = 1.0;
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.35);
    if (this.health <= 0) {
      this.playerDead = true;
      this.playerRespawnTimer = 4.0;
      this.deadEyeActive = false;
      this.pushNotif('You went down · Respawning in Downtown', 'bounty');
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
    if (this.ridingHorse) return this.horsePos;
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
      else if (e.code === 'KeyR') {
        if (this.currentTarget) this.triggerAction('rob');
        else this.startReload();
      } else if (e.code === 'KeyQ') this.triggerAction('lasso');
      else if (e.code === 'KeyV') this.triggerAction('dynamite');
      else if (e.code === 'KeyB') this.togglePlayerRagdoll();
      else if (e.code === 'KeyE') this.toggleMountHorse();
      else if (e.code === 'KeyH') this.whistleHorse();
      else if (e.code === 'KeyX' || e.code === 'Tab') {
        e.preventDefault();
        this.toggleDeadEye();
      } else if (e.code === 'Digit1') this.setWeapon('revolver');
      else if (e.code === 'Digit2') this.setWeapon('shotgun');
      else if (e.code === 'Digit3') this.setWeapon('repeater');
      else if (e.code === 'Digit4') this.setWeapon('lasso');
      else if (e.code === 'Digit5') this.setWeapon('dynamite');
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

    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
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
    if (this.activeWeapon === 'revolver' || this.activeWeapon === 'shotgun' || this.activeWeapon === 'repeater') {
      this.fireGun(this.activeWeapon);
    } else if (this.activeWeapon === 'lasso') {
      this.triggerAction('lasso');
    } else if (this.activeWeapon === 'dynamite') {
      this.throwDynamite();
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
    const worldScale = this.deadEyeActive ? 0.28 : 1.0;
    const dt = rawDt * worldScale;
    this.elapsed += rawDt;
    this.audio.setTimeScale(this.deadEyeActive ? 0.45 : 1.0);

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
      this.playerRespawnTimer -= rawDt;
      if (this.playerRespawnTimer <= 0) {
        this.playerDead = false;
        this.health = this.maxHealth;
        this.wantedLevel = Math.max(0, this.wantedLevel - 1);
        this.playerBody.setTranslation({ x: 0, y: groundHeightAt(0, 18) + 1.1, z: 18 }, true);
        this.pushNotif('Recovered at Red Mesa', 'info');
      }
    }

    this.updateTimers(rawDt);
    this.updatePlayer(rawDt, dt);
    this.updateHorse(dt);
    this.updateNpcs(dt);
    this.updateLasso(dt);
    this.updateDynamite(dt);

    // Step real Rapier3D physics world!
    this.rapierWorld.timestep = dt;
    this.rapierWorld.step();

    this.syncDynamicProps(dt);
    this.updateEnvironment(dt);
    this.updateParticlesAndTracers(rawDt);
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
      if (this.muzzleFlashTimer <= 0) this.muzzleLight.intensity = 0;
    }
    if (this.armSwingTimer > 0) this.armSwingTimer = Math.max(0, this.armSwingTimer - rawDt);

    if (this.reloading) {
      this.reloadTimer -= rawDt;
      if (this.reloadTimer <= 0) {
        this.reloading = false;
        const k = this.activeWeapon;
        if (k === 'revolver' || k === 'shotgun' || k === 'repeater') {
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
      this.playerRagdoll.update(dt, true, this.elapsed);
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
      if (this.hasPlayerPrevVel && this.playerRagdoll.getAge() > 0.08) {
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

        const frameImpact = Math.max(torsoDeltaV, headDeltaV);
        if (frameImpact >= 1.8) {
          this.playerImpactAccum += frameImpact;
        } else {
          this.playerImpactAccum = Math.max(0, this.playerImpactAccum - rawDt * 24);
        }

        if (this.playerImpactCooldown <= 0 && this.playerImpactAccum >= 5.4) {
          const force = this.playerImpactAccum;
          this.playerImpactAccum = 0;
          this.playerImpactCooldown = 0.22;
          const dmg = Math.max(4, Math.round((force - 3.6) * 3.8));
          this.damagePlayer(dmg);
          this.audio.playImpact(Math.min(1.5, force / 12));
          this.shakeIntensity = Math.max(this.shakeIntensity, Math.min(0.65, force / 22));
          this.spawnDustBurst(rt.x, rt.y, rt.z, 6);
          this.pushNotif(`Impact · -${dmg} HP`, 'bounty');
        }
      }
      this.prevPlayerTorsoVel.copy(curTorsoV);
      this.prevPlayerHeadVel.copy(curHeadV);
      this.hasPlayerPrevVel = true;
      return;
    }

    if (this.ridingHorse) {
      this.prevPlayerVy = 0;
      this.playerWasGrounded = true;
      // Steer horse
      this.horseYaw -= sideInput * rawDt * 2.2;
      const targetSpeed = fwdInput > 0 ? (sprinting && this.stamina > 5 ? 18.5 : 10.5) : fwdInput < 0 ? -4.5 : 0;
      this.horseSpeed = THREE.MathUtils.damp(this.horseSpeed, targetSpeed, 5.5, rawDt);
      if (sprinting && fwdInput > 0) this.stamina = Math.max(0, this.stamina - rawDt * 11);
      else this.stamina = Math.min(100, this.stamina + rawDt * 14);

      const moveDist = this.horseSpeed * rawDt;
      const nx = THREE.MathUtils.clamp(this.horsePos.x + Math.sin(this.horseYaw) * moveDist, -WORLD_HALF + 20, WORLD_HALF - 20);
      const nz = THREE.MathUtils.clamp(this.horsePos.z + Math.cos(this.horseYaw) * moveDist, -WORLD_HALF + 20, WORLD_HALF - 20);

      // Avoid clipping through building boxes
      if (!this.hitsBuilding(nx, nz, 1.0)) {
        this.horsePos.x = nx;
        this.horsePos.z = nz;
      }
      this.horsePos.y = groundHeightAt(this.horsePos.x, this.horsePos.z);

      this.playerBody.setTranslation({ x: this.horsePos.x, y: this.horsePos.y + 1.25, z: this.horsePos.z }, true);
      this.playerRig.root.position.set(this.horsePos.x, this.horsePos.y + 0.34, this.horsePos.z);
      this.playerRig.root.rotation.y = this.horseYaw;
      this.playerRig.leftLegPivot.rotation.set(-0.75, 0, -0.32);
      this.playerRig.rightLegPivot.rotation.set(-0.75, 0, 0.32);
      this.playerRig.leftKneePivot.rotation.set(0.95, 0, 0);
      this.playerRig.rightKneePivot.rotation.set(0.95, 0, 0);
      this.playerRig.leftArmPivot.rotation.set(-0.45, 0, 0);
      this.playerRig.rightArmPivot.rotation.set(-0.45, 0, 0);
      this.playerRig.leftElbowPivot.rotation.set(-0.72, 0, 0);
      this.playerRig.rightElbowPivot.rotation.set(-0.72, 0, 0);

      // Ramming NPCs on horseback launches them into full articulated ragdolls!
      if (Math.abs(this.horseSpeed) > 6.5) {
        const hx = Math.sin(this.horseYaw);
        const hz = Math.cos(this.horseYaw);
        for (const npc of this.npcs) {
          if (npc.state === 'ragdoll' || npc.state === 'dead') continue;
          const nt = npc.body.translation();
          const dx = nt.x - this.horsePos.x;
          const dz = nt.z - this.horsePos.z;
          if (Math.hypot(dx, dz) < 1.95) {
            this.audio.playImpact(1.3);
            this.audio.playScream('horror', 0.6);
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.25);
            this.spawnDustBurst(nt.x, nt.y, nt.z, 8);
            this.popNpcHat(npc, hx * 6, 6, hz * 6);
            this.carveNpcVoxel(npc, 'torso', _v3.set(nt.x, nt.y + 0.35, nt.z), _v2.set(hx, 0.4, hz), 0.14, false, 8, 'torso');
            this.enterRagdoll(npc, hx * 520 + (Math.random() - 0.5) * 180, 310, hz * 520 + (Math.random() - 0.5) * 180, 4.0, 'torso');
            this.speak(npc, pickLine('shove'), 'panic', 3.0);
            npc.health -= 24;
            if (npc.health <= 0) {
              this.killNpc(npc);
              this.spawnGroundSplatter(nt.x, nt.z, 0.72);
            }
          }
        }
      }

      if (Math.abs(this.horseSpeed) > 1.5) {
        this.footstepAccum += rawDt * (sprinting ? 4.2 : 2.6);
        if (this.footstepAccum >= 1) {
          this.footstepAccum = 0;
          this.audio.playFootstep(true);
          this.spawnDustBurst(this.horsePos.x, this.horsePos.y + 0.1, this.horsePos.z, 2);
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

    // On-foot fall damage when landing hard from height
    if (!this.playerWasGrounded && grounded && this.prevPlayerVy < -9.5) {
      const dmg = Math.max(4, Math.round((Math.abs(this.prevPlayerVy) - 8.2) * 3.8));
      this.damagePlayer(dmg);
      this.audio.playImpact(Math.min(1.4, Math.abs(this.prevPlayerVy) / 13));
      this.shakeIntensity = Math.max(this.shakeIntensity, this.prevPlayerVy < -16.5 ? 0.6 : 0.35);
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

    // Sync player visual rig with articulated knees and elbows
    this.playerRig.root.position.set(pt.x, pt.y - 0.88, pt.z);
    this.playerRig.root.rotation.y = this.playerYaw;
    const moving = len > 0.01;
    const swing = moving ? Math.sin(this.playerWalkCycle) * (sprinting ? 0.72 : 0.48) : 0;
    const kneeFlexL = moving ? Math.max(0.08, Math.cos(this.playerWalkCycle) * (sprinting ? 0.85 : 0.48) + 0.12) : 0.04;
    const kneeFlexR = moving ? Math.max(0.08, -Math.cos(this.playerWalkCycle) * (sprinting ? 0.85 : 0.48) + 0.12) : 0.04;
    this.playerRig.leftLegPivot.rotation.set(swing, 0, 0);
    this.playerRig.rightLegPivot.rotation.set(-swing, 0, 0);
    this.playerRig.leftKneePivot.rotation.set(kneeFlexL, 0, 0);
    this.playerRig.rightKneePivot.rotation.set(kneeFlexR, 0, 0);
    this.playerRig.leftArmPivot.rotation.set(-swing * 0.65, 0, 0);
    this.playerRig.leftElbowPivot.rotation.set(moving ? (sprinting ? -1.15 : -0.45) : -0.18, 0, 0);

    if (this.isAiming || this.armSwingTimer > 0) {
      this.playerRig.rightArmPivot.rotation.x = -Math.PI / 2 + (this.armSwingTimer > 0 ? 0.35 : 0);
      this.playerRig.rightElbowPivot.rotation.set(this.armSwingTimer > 0 ? -0.32 : -0.1, 0, 0);
    } else {
      this.playerRig.rightArmPivot.rotation.x = swing * 0.55;
      this.playerRig.rightElbowPivot.rotation.set(moving ? (sprinting ? -1.1 : -0.42) : -0.2, 0, 0);
    }
    void dt;
  }

  private updateHorse(dt: number) {
    if (this.horseWhistleTarget && !this.ridingHorse) {
      const p = this.getPlayerPos();
      const dx = p.x - this.horsePos.x;
      const dz = p.z - this.horsePos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 3.4) {
        this.horseWhistleTarget = false;
        this.horseSpeed = 0;
      } else {
        this.horseYaw = Math.atan2(dx, dz);
        this.horseSpeed = Math.min(13, dist * 1.4);
        this.horsePos.x += (dx / dist) * this.horseSpeed * dt;
        this.horsePos.z += (dz / dist) * this.horseSpeed * dt;
        this.horsePos.y = groundHeightAt(this.horsePos.x, this.horsePos.z);
      }
    }

    this.horseRig.root.position.copy(this.horsePos);
    this.horseRig.root.rotation.y = this.horseYaw;
    if (Math.abs(this.horseSpeed) > 0.25) {
      // Spin all 4 ATV wheels smoothly forward/backward
      const wheelSpin = dt * this.horseSpeed * 2.4;
      for (const w of this.horseRig.legs) w.rotation.x += wheelSpin;
      // Subtle chassis suspension rumble over terrain
      this.horseRig.body.position.y = 0.66 + Math.sin(this.elapsed * 26) * 0.012;
      const steer = this.ridingHorse ? ((this.keys['KeyA'] || this.keys['ArrowLeft'] ? 1 : 0) - (this.keys['KeyD'] || this.keys['ArrowRight'] ? 1 : 0)) : 0;
      this.horseRig.neckPivot.rotation.y = THREE.MathUtils.damp(this.horseRig.neckPivot.rotation.y, steer * 0.35, 10, dt);
      this.horseRig.neckPivot.rotation.x = 0;
      this.horseRig.tailPivot.rotation.z = Math.sin(this.elapsed * 18) * 0.06;
    } else {
      this.horseRig.body.position.y = 0.66;
      this.horseRig.neckPivot.rotation.y = THREE.MathUtils.damp(this.horseRig.neckPivot.rotation.y, 0, 10, dt);
      this.horseRig.tailPivot.rotation.z = Math.sin(this.elapsed * 2.5) * 0.025;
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

      // Sync real 6-body articulated Rapier3D ragdoll + Euphoria active muscles & joint limits!
      if (npc.ragdoll) {
        npc.ragdoll.update(dt, npc.state !== 'dead', this.elapsed);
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
            if (frameImpact >= 1.8) {
              npc.impactAccum += frameImpact;
            } else {
              npc.impactAccum = Math.max(0, npc.impactAccum - dt * 24);
            }

            if (npc.impactCooldown <= 0 && npc.impactAccum >= 5.2) {
              const force = npc.impactAccum;
              npc.impactAccum = 0;
              npc.impactCooldown = 0.22;
              const dmg = Math.max(5, Math.round((force - 3.4) * 4.0));
              npc.health -= dmg;
              this.audio.playImpact(Math.min(1.4, force / 12));
              if (dmg >= 14) {
                this.audio.playScream(headStruck || dmg >= 22 ? 'horror' : 'pain', 0.48);
              }
              this.spawnDustBurst(rt.x, rt.y, rt.z, 5);
              if (dmg >= 10) {
                const hitZone: HitZone = headStruck ? 'head' : 'torso';
                const hitPt = headStruck ? npc.ragdoll.getHeadPosition(_v4) : _v4.set(rt.x, rt.y, rt.z);
                this.carveNpcVoxel(
                  npc,
                  hitZone,
                  hitPt,
                  _v3.set(0, 0.8, 0),
                  0.14,
                  dmg >= 22,
                  7,
                  headStruck ? 'head' : 'torso',
                );
                this.spawnGroundSplatter(rt.x, rt.z, 0.52);
              }
              if (npc.health <= 0) {
                this.killNpc(npc);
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
        targetYaw = Math.atan2(dxToP, dzToP);
        npc.rig.leftArmPivot.rotation.x = -0.65;
        npc.rig.leftElbowPivot.rotation.x = -1.3;
        npc.rig.rightArmPivot.rotation.x = -0.55;
        npc.rig.rightElbowPivot.rotation.x = -1.15;
        if (distToP > 2.2) {
          moveSpeed = npc.limping ? 2.5 : 5.4;
        } else if (npc.attackCooldown <= 0) {
          npc.attackCooldown = 1.1;
          npc.rig.rightArmPivot.rotation.x = -1.55;
          npc.rig.rightElbowPivot.rotation.x = -0.18;
          this.audio.playImpact(0.7);
          this.damagePlayer(8);
        }
        if (distToP > 32) npc.state = 'patrol';
      } else if (npc.state === 'shoot') {
        targetYaw = Math.atan2(dxToP, dzToP);
        npc.rig.rightArmPivot.rotation.x = -1.5;
        npc.rig.rightElbowPivot.rotation.x = -0.12;
        if (distToP > 19) moveSpeed = npc.limping ? 2.2 : 4.2;
        if (distToP < 36 && npc.attackCooldown <= 0) {
          npc.attackCooldown = 1.4 + Math.random() * 0.9;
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

        // Lawmen auto-engage if player is Wanted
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

  private updateDynamite(dt: number) {
    let lit = false;
    for (let i = this.activeDynamites.length - 1; i >= 0; i--) {
      const d = this.activeDynamites[i];
      d.fuse -= dt;
      const t = d.body.translation();
      const r = d.body.rotation();
      d.mesh.position.set(t.x, t.y, t.z);
      d.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      if (!lit) {
        this.dynamiteLight.position.set(t.x, t.y + 0.25, t.z);
        this.dynamiteLight.intensity = 4 + Math.sin(this.elapsed * 32) * 3.5;
        lit = true;
      }

      if (d.fuse <= 0) {
        this.scene.remove(d.mesh);
        this.rapierWorld.removeRigidBody(d.body);
        this.activeDynamites.splice(i, 1);
        this.triggerExplosion(t.x, t.y, t.z);
      }
    }
    if (!lit && this.dynamiteLight.intensity !== 0) {
      this.dynamiteLight.intensity = 0;
    }
  }

  private syncDynamicProps(dt: number) {
    for (let i = this.props.length - 1; i >= 0; i--) {
      const p = this.props[i];
      if (p.exploded) continue;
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
      const cx = Math.sin(this.cameraYaw) * 28;
      const cz = Math.cos(this.cameraYaw) * 28 - 4;
      this.camera.position.set(cx, groundHeightAt(cx, cz) + 9.5, cz);
      this.camera.lookAt(0, 2.5, -4);
      return;
    }

    const p = this.getPlayerPos();
    const targetDist = this.isAiming ? 2.6 : this.ridingHorse ? 7.2 : 5.4;
    const targetHeight = this.isAiming ? 1.55 : this.ridingHorse ? 2.85 : 2.15;
    const sideOffset = this.isAiming ? 0.95 : 0.45;

    _camTarget.set(
      p.x + Math.cos(this.cameraYaw) * sideOffset,
      p.y + (this.ridingHorse ? 2.0 : 1.0),
      p.z - Math.sin(this.cameraYaw) * sideOffset,
    );

    const horiz = Math.cos(this.cameraPitch) * targetDist;
    const desiredX = _camTarget.x + Math.sin(this.cameraYaw) * horiz;
    const desiredZ = _camTarget.z + Math.cos(this.cameraYaw) * horiz;
    const terrainFloor = groundHeightAt(desiredX, desiredZ) + 0.8;
    const desiredY = Math.max(terrainFloor, _camTarget.y + Math.sin(this.cameraPitch) * targetDist + targetHeight * 0.25);

    _desiredCamPos.set(desiredX, desiredY, desiredZ);
    this.camera.position.lerp(_desiredCamPos, 1 - Math.exp(-rawDt * 14));

    // Camera FOV widening on gallop / tighten on aim
    const targetFov = this.isAiming ? 44 : this.ridingHorse && Math.abs(this.horseSpeed) > 12 ? 70 : 60;
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 8, rawDt);
    this.camera.updateProjectionMatrix();

    if (this.shakeIntensity > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
    }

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
    this.cleanupListeners();
    this.dynamiteStickGeo?.dispose();
    this.dynamiteStickMat?.dispose();
    this.dynamiteSparkGeo?.dispose();
    this.dynamiteSparkMat?.dispose();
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
    this.audio.dispose();
    this.textures?.dispose();
    this.renderer?.dispose();
  }
}
