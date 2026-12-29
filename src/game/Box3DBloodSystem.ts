import * as THREE from 'three';
import Box3D, { type B3Body, type B3World, type Box3DModule } from 'box3d-wasm/standard';
import { groundHeightAt } from './terrain';

export const BLUE_BLOOD_PALETTE = [
  0x0ea5e9, // electric cyan-blue
  0x1d4ed8, // rich royal cobalt
  0x0284c7, // deep azure blue
  0x2563eb, // vivid sapphire
  0x0b3a7a, // dark venous blue
  0x38bdf8, // bright arterial ice-blue
] as const;

export function pickBlueBloodColor(): number {
  return BLUE_BLOOD_PALETTE[Math.floor(Math.random() * BLUE_BLOOD_PALETTE.length)];
}

export interface WallColliderBox {
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  topY: number;
}

interface FlyingDrop {
  active: boolean;
  body: B3Body | null;
  shapeTag: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  color: number;
  size: number;
  life: number;
  maxLife: number;
  fallbackPos: THREE.Vector3;
  fallbackVel: THREE.Vector3;
}

interface WallSplat {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  life: number;
}

interface WallDrip {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  floorY: number;
  speed: number;
  phase: number;
  trailAccum: number;
  maxTravel: number;
  traveled: number;
  color: number;
  size: number;
  life: number;
}

interface GroundPuddle {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  life: number;
}

const _zAxis = new THREE.Vector3(0, 0, 1);
const _normal = new THREE.Vector3();

/**
 * Real Box3D.wasm (Erin Catto's 3D physics engine compiled to WebAssembly)
 * driving sticky, wall-clinging, slowly dripping blue voxel blood splatters.
 */
export class Box3DBloodSystem {
  private scene: THREE.Scene;
  private b3: Box3DModule | null = null;
  private world: B3World | null = null;
  private ready = false;
  private disposed = false;
  private pendingWalls: WallColliderBox[] = [];
  private wallShapeTags = new Set<number>();
  private dropByShapeTag = new Map<number, FlyingDrop>();

  private geo: THREE.BoxGeometry;
  private flyingDrops: FlyingDrop[] = [];
  private wallSplats: WallSplat[] = [];
  private wallDrips: WallDrip[] = [];
  private groundPuddles: GroundPuddle[] = [];
  private wallSplatCursor = 0;
  private groundPuddleCursor = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.geo = new THREE.BoxGeometry(1, 1, 1);

    // Flying 3D blood voxel droplets (backed by real Box3D.wasm dynamic rigid bodies!)
    for (let i = 0; i < 120; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x0ea5e9,
        roughness: 0.2,
        metalness: 0.14,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.flyingDrops.push({
        active: false,
        body: null,
        shapeTag: -1,
        mesh,
        mat,
        color: 0x0ea5e9,
        size: 0.08,
        life: 0,
        maxLife: 3.5,
        fallbackPos: new THREE.Vector3(),
        fallbackVel: new THREE.Vector3(),
      });
    }

    // Glossy flat blue voxel splatters stuck onto walls & drip trail cubes
    for (let i = 0; i < 280; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x0284c7,
        roughness: 0.22,
        metalness: 0.12,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.wallSplats.push({ active: false, mesh, mat, life: 0 });
    }

    // Slowly creeping viscous blue wall drips sliding straight down surfaces
    for (let i = 0; i < 84; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        roughness: 0.18,
        metalness: 0.16,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.wallDrips.push({
        active: false,
        mesh,
        mat,
        x: 0,
        y: 0,
        z: 0,
        nx: 0,
        nz: 1,
        floorY: 0,
        speed: 0.28,
        phase: 0,
        trailAccum: 0,
        maxTravel: 2.2,
        traveled: 0,
        color: 0x0ea5e9,
        size: 0.08,
        life: 0,
      });
    }

    // Glossy chunky blue puddles on sidewalks & streets
    for (let i = 0; i < 84; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x0b52b8,
        roughness: 0.22,
        metalness: 0.14,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.groundPuddles.push({ active: false, mesh, mat, life: 0 });
    }
  }

  public async init(): Promise<void> {
    try {
      const b3 = await Box3D();
      if (this.disposed) return;
      this.b3 = b3;
      this.world = new b3.World({
        gravity: { x: 0, y: -19.62, z: 0 },
        enableSleep: true,
        enableContinuous: true,
      });

      // Add flat urban floor plane into Box3D.wasm world
      const floorBody = this.world.createBody({
        type: 'static',
        position: { x: 0, y: -0.5, z: 0 },
      });
      const floorShape = floorBody.createBox({
        halfExtents: { x: 260, y: 0.5, z: 260 },
        friction: 0.85,
        restitution: 0.05,
        enableContactEvents: true,
        enableHitEvents: true,
      });
      if (floorShape.userData !== undefined) {
        this.wallShapeTags.add(-999999);
      }

      // Mirror every registered building wall into Box3D.wasm
      for (const wall of this.pendingWalls) {
        this.createWallInWorld(wall);
      }
      this.pendingWalls.length = 0;
      this.ready = true;
    } catch (err) {
      console.warn('Box3D.wasm failed to initialize, continuing safely:', err);
    }
  }

  public registerWall(wall: WallColliderBox) {
    if (this.world) {
      this.createWallInWorld(wall);
    } else {
      this.pendingWalls.push(wall);
    }
  }

  private createWallInWorld(wall: WallColliderBox) {
    if (!this.world) return;
    const baseY = groundHeightAt(wall.cx, wall.cz);
    const halfH = Math.max(1.5, (wall.topY - baseY) * 0.5);
    const body = this.world.createBody({
      type: 'static',
      position: { x: wall.cx, y: baseY + halfH, z: wall.cz },
    });
    const shape = body.createBox({
      halfExtents: { x: wall.hx, y: halfH, z: wall.hz },
      friction: 0.95,
      restitution: 0.02,
      enableContactEvents: true,
      enableHitEvents: true,
    });
    const tag = shape.userData ?? body.userData ?? -1;
    if (tag >= 0) this.wallShapeTags.add(tag);
  }

  public spawnBloodSpray(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    count: number,
    speed = 8.5,
    spread = 0.65,
  ) {
    // 1. Real Box3D.wasm dynamic flying blue voxel droplets!
    for (let i = 0; i < count; i++) {
      this.spawnFlyingDrop(origin, dir, speed * (0.65 + Math.random() * 0.7), spread);
    }

    // 2. Immediate Box3D.wasm raycast behind wound so shooting someone near a wall splashes & drips right away!
    if (this.world && this.ready) {
      const rayLen = 4.8;
      const res = this.world.castRayClosest(
        { x: origin.x, y: origin.y, z: origin.z },
        { x: dir.x * rayLen, y: (dir.y - 0.08) * rayLen, z: dir.z * rayLen },
      );
      if (res.hit && Math.abs(res.normal.y) < 0.45) {
        const splatCount = Math.min(6, Math.max(2, Math.floor(count * 0.5)));
        for (let i = 0; i < splatCount; i++) {
          const jitterR = (Math.random() - 0.5) * 0.62;
          const jitterY = (Math.random() - 0.5) * 0.52;
          const tx = -res.normal.z;
          const tz = res.normal.x;
          this.stickToWall(
            res.point.x + tx * jitterR,
            res.point.y + jitterY,
            res.point.z + tz * jitterR,
            res.normal.x,
            res.normal.z,
            pickBlueBloodColor(),
            0.12 + Math.random() * 0.14,
            true,
          );
        }
      }
    }
  }

  private spawnFlyingDrop(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    speed: number,
    spread: number,
  ) {
    let slot: FlyingDrop | null = null;
    for (let i = 0; i < this.flyingDrops.length; i++) {
      const d = this.flyingDrops[i];
      if (!d.active) {
        slot = d;
        break;
      }
      if (!slot || d.life < slot.life) slot = d;
    }
    if (!slot) return;

    this.releaseDropBody(slot);

    const color = pickBlueBloodColor();
    const size = 0.055 + Math.random() * 0.055;
    const vx = (dir.x + (Math.random() - 0.5) * spread * 2) * speed;
    const vy = Math.max(1.2, (dir.y + (Math.random() - 0.2) * spread * 1.4) * speed + 1.8);
    const vz = (dir.z + (Math.random() - 0.5) * spread * 2) * speed;

    slot.active = true;
    slot.color = color;
    slot.size = size;
    slot.maxLife = 3.2 + Math.random() * 1.6;
    slot.life = slot.maxLife;
    slot.mat.color.setHex(color);
    slot.mesh.scale.set(size, size, size);
    slot.mesh.position.copy(origin);
    slot.mesh.visible = true;
    slot.fallbackPos.copy(origin);
    slot.fallbackVel.set(vx, vy, vz);

    if (this.world && this.ready) {
      const body = this.world.createBody({
        type: 'dynamic',
        position: { x: origin.x, y: Math.max(groundHeightAt(origin.x, origin.z) + 0.15, origin.y), z: origin.z },
        linearVelocity: { x: vx, y: vy, z: vz },
        angularVelocity: {
          x: (Math.random() - 0.5) * 18,
          y: (Math.random() - 0.5) * 18,
          z: (Math.random() - 0.5) * 18,
        },
        linearDamping: 0.12,
        angularDamping: 0.15,
      });
      const shape = body.createBox({
        halfExtents: { x: size * 0.5, y: size * 0.5, z: size * 0.5 },
        density: 1.4,
        friction: 0.9,
        restitution: 0.05,
        enableContactEvents: true,
        enableHitEvents: true,
      });
      const tag = shape.userData ?? -1;
      slot.body = body;
      slot.shapeTag = tag;
      if (tag >= 0) {
        this.dropByShapeTag.set(tag, slot);
      }
      // Clean up JS shape wrapper handle while keeping shape alive inside body
      shape.delete?.();
    }
  }

  private releaseDropBody(drop: FlyingDrop) {
    if (drop.shapeTag >= 0) {
      this.dropByShapeTag.delete(drop.shapeTag);
      drop.shapeTag = -1;
    }
    if (drop.body) {
      try {
        drop.body.destroy();
        drop.body.delete?.();
      } catch {
        // Already destroyed with world
      }
      drop.body = null;
    }
  }

  public stickToWall(
    wx: number,
    wy: number,
    wz: number,
    nx: number,
    nz: number,
    color: number,
    size = 0.14,
    spawnDrip = true,
  ) {
    const slot = this.wallSplats[this.wallSplatCursor % this.wallSplats.length];
    this.wallSplatCursor++;

    const nLen = Math.hypot(nx, nz) || 1;
    const nnx = nx / nLen;
    const nnz = nz / nLen;

    slot.active = true;
    slot.life = 42 + Math.random() * 14;
    slot.mat.color.setHex(color);
    slot.mesh.visible = true;
    slot.mesh.position.set(wx + nnx * 0.028, wy, wz + nnz * 0.028);
    _normal.set(nnx, 0, nnz);
    slot.mesh.quaternion.setFromUnitVectors(_zAxis, _normal);
    slot.mesh.scale.set(
      size * (0.9 + Math.random() * 0.9),
      size * (0.9 + Math.random() * 0.8),
      0.032,
    );

    if (spawnDrip && Math.random() < 0.85) {
      this.spawnWallDrip(wx, wy, wz, nnx, nnz, color, size * 0.56);
    }
  }

  private spawnWallDrip(
    wx: number,
    wy: number,
    wz: number,
    nx: number,
    nz: number,
    color: number,
    size: number,
  ) {
    let slot: WallDrip | null = null;
    for (let i = 0; i < this.wallDrips.length; i++) {
      const d = this.wallDrips[i];
      if (!d.active) {
        slot = d;
        break;
      }
      if (!slot || d.life < slot.life) slot = d;
    }
    if (!slot) return;

    const floorY = groundHeightAt(wx, wz) + 0.04;
    if (wy <= floorY + 0.08) return;

    slot.active = true;
    slot.x = wx;
    slot.y = wy;
    slot.z = wz;
    slot.nx = nx;
    slot.nz = nz;
    slot.floorY = floorY;
    slot.speed = 0.24 + Math.random() * 0.48;
    slot.phase = Math.random() * Math.PI * 2;
    slot.trailAccum = 0;
    slot.maxTravel = 0.85 + Math.random() * 2.4;
    slot.traveled = 0;
    slot.color = color;
    slot.size = Math.max(0.055, size);
    slot.life = 8.5 + Math.random() * 5.0;
    slot.mat.color.setHex(color);
    slot.mesh.visible = true;
    slot.mesh.position.set(wx + nx * 0.034, wy, wz + nz * 0.034);
    _normal.set(nx, 0, nz);
    slot.mesh.quaternion.setFromUnitVectors(_zAxis, _normal);
    slot.mesh.scale.set(slot.size * 0.9, slot.size * 1.45, 0.038);
  }

  public spawnGroundPuddle(x: number, z: number, radius = 0.45, color?: number) {
    const slot = this.groundPuddles[this.groundPuddleCursor % this.groundPuddles.length];
    this.groundPuddleCursor++;

    slot.active = true;
    slot.life = 36 + Math.random() * 12;
    slot.mat.color.setHex(color ?? pickBlueBloodColor());
    slot.mesh.visible = true;
    const gy = groundHeightAt(x, z);
    slot.mesh.position.set(x, gy + 0.022, z);
    slot.mesh.rotation.set(0, Math.random() * Math.PI * 2, 0);
    slot.mesh.scale.set(
      radius * (0.8 + Math.random() * 0.55),
      0.028,
      radius * (0.8 + Math.random() * 0.55),
    );
  }

  public update(dt: number, elapsed: number) {
    if (this.disposed) return;

    // 1. Step real Erin Catto Box3D.wasm simulation!
    if (this.world && this.ready) {
      this.world.step(Math.min(dt, 0.033), 3);

      // Process real Box3D contact hit events -> stick blue voxel blood onto building walls!
      const events = this.world.getContactEvents();
      if (events.hit && events.hit.length > 0) {
        for (let i = 0; i < events.hit.length; i++) {
          const ev = events.hit[i];
          let drop = this.dropByShapeTag.get(ev.shapeUserDataA);
          let nx = ev.normal.x;
          let ny = ev.normal.y;
          let nz = ev.normal.z;
          if (!drop) {
            drop = this.dropByShapeTag.get(ev.shapeUserDataB);
            // Normal points from A to B; flip so it points outward from wall toward droplet
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }
          if (!drop || !drop.active) continue;

          if (Math.abs(ny) < 0.45) {
            // WALL HIT! Stick flat blue voxel blot right onto wall & begin dripping down!
            this.stickToWall(
              ev.point.x,
              ev.point.y,
              ev.point.z,
              nx,
              nz,
              drop.color,
              drop.size * 2.15,
              true,
            );
            drop.active = false;
            drop.mesh.visible = false;
            this.releaseDropBody(drop);
          } else if (ny > 0.55) {
            // GROUND HIT! Leave glossy blue voxel puddle
            this.spawnGroundPuddle(
              ev.point.x,
              ev.point.z,
              drop.size * 3.8,
              drop.color,
            );
            drop.active = false;
            drop.mesh.visible = false;
            this.releaseDropBody(drop);
          }
        }
      }
    }

    // 2. Sync active flying blue voxel droplets to their Box3D.wasm rigid body transforms
    for (let i = 0; i < this.flyingDrops.length; i++) {
      const d = this.flyingDrops[i];
      if (!d.active) continue;
      d.life -= dt;
      if (d.life <= 0) {
        d.active = false;
        d.mesh.visible = false;
        this.releaseDropBody(d);
        continue;
      }

      if (d.body) {
        const pos = d.body.getPosition();
        const rot = d.body.getRotation();
        d.mesh.position.set(pos.x, pos.y, pos.z);
        d.mesh.quaternion.set(rot.x, rot.y, rot.z, rot.w);

        const gy = groundHeightAt(pos.x, pos.z) + d.size * 0.5;
        if (pos.y <= gy + 0.01) {
          this.spawnGroundPuddle(pos.x, pos.z, d.size * 3.8, d.color);
          d.active = false;
          d.mesh.visible = false;
          this.releaseDropBody(d);
        }
      } else {
        // Fallback during initial WASM load frame
        d.fallbackVel.y -= 19.62 * dt;
        d.fallbackPos.addScaledVector(d.fallbackVel, dt);
        d.mesh.position.copy(d.fallbackPos);
        const gy = groundHeightAt(d.fallbackPos.x, d.fallbackPos.z) + d.size * 0.5;
        if (d.fallbackPos.y <= gy) {
          this.spawnGroundPuddle(d.fallbackPos.x, d.fallbackPos.z, d.size * 3.5, d.color);
          d.active = false;
          d.mesh.visible = false;
        }
      }
    }

    // 3. Viscous blue blood dripping straight down walls (stick-slip pulsing + continuous vertical voxel streak!)
    for (let i = 0; i < this.wallDrips.length; i++) {
      const drip = this.wallDrips[i];
      if (!drip.active) continue;
      drip.life -= dt;
      if (drip.life <= 0 || drip.traveled >= drip.maxTravel) {
        drip.active = false;
        drip.mesh.visible = false;
        continue;
      }

      // Organic stick-slip viscosity pulse
      const pulse = 0.55 + 0.45 * Math.sin(elapsed * 5.2 + drip.phase);
      const stepY = drip.speed * pulse * dt;
      drip.y -= stepY;
      drip.traveled += stepY;
      drip.trailAccum += stepY;

      // Leave a thin vertical blue voxel drip trail cube behind the falling bead!
      if (drip.trailAccum >= drip.size * 0.92) {
        drip.trailAccum = 0;
        const trail = this.wallSplats[this.wallSplatCursor % this.wallSplats.length];
        this.wallSplatCursor++;
        trail.active = true;
        trail.life = 38 + Math.random() * 12;
        trail.mat.color.setHex(drip.color);
        trail.mesh.visible = true;
        trail.mesh.position.set(
          drip.x + drip.nx * 0.026,
          drip.y + drip.size * 0.65,
          drip.z + drip.nz * 0.026,
        );
        _normal.set(drip.nx, 0, drip.nz);
        trail.mesh.quaternion.setFromUnitVectors(_zAxis, _normal);
        trail.mesh.scale.set(drip.size * 0.62, drip.size * 1.45, 0.026);
      }

      // Stretch teardrop slightly as it slides down the wall
      const stretch = 1.35 + pulse * 0.55;
      drip.mesh.position.set(drip.x + drip.nx * 0.034, drip.y, drip.z + drip.nz * 0.034);
      drip.mesh.scale.set(drip.size * 0.85, drip.size * stretch, 0.036);

      if (drip.y <= drip.floorY) {
        // Drip reaches bottom of the wall -> tiny blue puddle forms on the sidewalk!
        this.spawnGroundPuddle(
          drip.x + drip.nx * 0.14,
          drip.z + drip.nz * 0.14,
          drip.size * 3.2,
          drip.color,
        );
        drip.active = false;
        drip.mesh.visible = false;
      }
    }

    // 4. Expire old wall splatters and ground puddles smoothly
    for (let i = 0; i < this.wallSplats.length; i++) {
      const s = this.wallSplats[i];
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        s.mesh.visible = false;
      }
    }
    for (let i = 0; i < this.groundPuddles.length; i++) {
      const p = this.groundPuddles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.mesh.visible = false;
      }
    }
  }

  public clear() {
    for (const d of this.flyingDrops) {
      d.active = false;
      d.mesh.visible = false;
      this.releaseDropBody(d);
    }
    for (const s of this.wallSplats) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const drip of this.wallDrips) {
      drip.active = false;
      drip.mesh.visible = false;
    }
    for (const p of this.groundPuddles) {
      p.active = false;
      p.mesh.visible = false;
    }
  }

  public dispose() {
    this.disposed = true;
    this.clear();
    if (this.world) {
      try {
        this.world.destroy();
        this.world.delete?.();
      } catch {
        // Ignore teardown errors
      }
      this.world = null;
    }
    for (const d of this.flyingDrops) {
      this.scene.remove(d.mesh);
      d.mat.dispose();
    }
    for (const s of this.wallSplats) {
      this.scene.remove(s.mesh);
      s.mat.dispose();
    }
    for (const drip of this.wallDrips) {
      this.scene.remove(drip.mesh);
      drip.mat.dispose();
    }
    for (const p of this.groundPuddles) {
      this.scene.remove(p.mesh);
      p.mat.dispose();
    }
    this.geo.dispose();
    this.b3 = null;
    void this.b3;
  }
}
