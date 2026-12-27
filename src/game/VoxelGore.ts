import * as THREE from 'three';
import type { NpcProfile } from './npcData';
import type { HitZone } from './types';

export type VoxelLayer = 0 | 1 | 2; // 0 = outer skin/clothes, 1 = meat/muscle, 2 = bone/skull/ribs

interface VoxelCell {
  lx: number;
  ly: number;
  lz: number;
  origColor: number;
  color: number;
  layer: VoxelLayer;
  alive: boolean;
  stained: boolean;
}

export interface VoxelCarveCallback {
  (worldPos: THREE.Vector3, color: number, layer: VoxelLayer): void;
}

// Shared cube geometry & single material for all volumetric voxel body parts.
// IMPORTANT: vertexColors stays false so Three.js multiplies base white color by instanceColor cleanly.
const VOXEL_UNIT_GEO = new THREE.BoxGeometry(1, 1, 1);
const VOXEL_PART_MAT = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  roughness: 0.72,
  metalness: 0.04,
});

const COLOR_MEAT_DARK = 0x720e12;
const COLOR_MEAT_BRIGHT = 0xb5181c;
const COLOR_BLOOD_STAIN = 0x8f1115;
const COLOR_BRAIN = 0xc94252;
const COLOR_BONE = 0xe8e0cb;
const COLOR_BOOT = 0x261a12;
const COLOR_BELT = 0x3b2416;
const COLOR_BUCKLE = 0xc8a148;
const COLOR_EYE = 0x161412;
const COLOR_HAIR = 0x2e2118;
const COLOR_BADGE = 0xe6c15a;

const _dummy = new THREE.Object3D();
const _localHit = new THREE.Vector3();
const _worldPos = new THREE.Vector3();
const _tmpColor = new THREE.Color();

export class VoxelBodyPart {
  public readonly mesh: THREE.InstancedMesh;
  public readonly zone: HitZone;
  private readonly cells: VoxelCell[];
  private readonly sx: number;
  private readonly sy: number;
  private readonly sz: number;
  private readonly stainNeighborsRadiusSq: number;
  private aliveCount: number;

  constructor(
    zone: HitZone,
    cells: VoxelCell[],
    sx: number,
    sy: number,
    sz: number,
    offsetX = 0,
    offsetY = 0,
    offsetZ = 0,
  ) {
    this.zone = zone;
    this.cells = cells;
    this.sx = sx;
    this.sy = sy;
    this.sz = sz;
    this.aliveCount = cells.length;
    const maxDim = Math.max(sx, sy, sz);
    this.stainNeighborsRadiusSq = (maxDim * 1.45) ** 2;

    this.mesh = new THREE.InstancedMesh(VOXEL_UNIT_GEO, VOXEL_PART_MAT, cells.length);
    this.mesh.position.set(offsetX, offsetY, offsetZ);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // Keep frustum culling disabled because limbs move widely during ragdolling
    this.mesh.frustumCulled = false;

    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      _dummy.position.set(c.lx, c.ly, c.lz);
      _dummy.rotation.set(0, 0, 0);
      // Slight 0.99 scale gives subtle chunky voxel seams like Paint the Town Red
      _dummy.scale.set(sx * 0.995, sy * 0.995, sz * 0.995);
      _dummy.updateMatrix();
      this.mesh.setMatrixAt(i, _dummy.matrix);
      _tmpColor.setHex(c.origColor);
      this.mesh.setColorAt(i, _tmpColor);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /**
   * Carves a real 3D spherical crater into this voxel body part around worldPoint.
   * Outer skin/cloth voxels chip off to reveal dark crimson meat and solid ivory bone inside.
   */
  public carveAtWorldPoint(
    worldPoint: THREE.Vector3,
    radius: number,
    breakBone: boolean,
    maxCarve: number,
    onCarved: VoxelCarveCallback,
  ): number {
    if (this.aliveCount <= 2) return 0;

    this.mesh.updateMatrixWorld(true);
    _localHit.copy(worldPoint);
    this.mesh.worldToLocal(_localHit);

    const rSq = radius * radius;
    const carvedIndices: number[] = [];

    // Find closest voxel hits first so outer layers pop cleanly before interior layers
    let closestIdx = -1;
    let closestDistSq = Infinity;

    for (let i = 0; i < this.cells.length; i++) {
      const c = this.cells[i];
      if (!c.alive) continue;
      const dx = c.lx - _localHit.x;
      const dy = c.ly - _localHit.y;
      const dz = c.lz - _localHit.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < closestDistSq) {
        closestDistSq = dSq;
        closestIdx = i;
      }
      if (dSq <= rSq) {
        // Bones resist light gunfire so white skull/ribs/femur stay exposed inside wounds!
        if (c.layer === 2 && !breakBone) continue;
        carvedIndices.push(i);
      }
    }

    // Guarantee at least the nearest non-bone voxel gets carved on direct ray hit
    if (carvedIndices.length === 0 && closestIdx >= 0) {
      const cc = this.cells[closestIdx];
      if (cc.layer !== 2 || breakBone) {
        carvedIndices.push(closestIdx);
      }
    }

    if (carvedIndices.length === 0) return 0;

    // Sort outer layers first & limit burst size for super chunky readable craters + zero lag
    carvedIndices.sort((a, b) => this.cells[a].layer - this.cells[b].layer);
    const take = Math.min(carvedIndices.length, maxCarve);
    let actuallyCarved = 0;

    for (let k = 0; k < take; k++) {
      if (this.aliveCount <= 2) break;
      const idx = carvedIndices[k];
      const c = this.cells[idx];
      if (!c.alive) continue;
      c.alive = false;
      this.aliveCount--;
      actuallyCarved++;

      _dummy.position.set(c.lx, c.ly, c.lz);
      _dummy.scale.set(0, 0, 0);
      _dummy.updateMatrix();
      this.mesh.setMatrixAt(idx, _dummy.matrix);

      _worldPos.set(c.lx, c.ly, c.lz).applyMatrix4(this.mesh.matrixWorld);
      onCarved(_worldPos, c.color, c.layer);

      // Stain exposed neighboring outer/meat voxels with fresh blood so craters look raw & wet
      for (let j = 0; j < this.cells.length; j++) {
        const n = this.cells[j];
        if (!n.alive || n.stained || n.layer === 2) continue;
        const ndx = n.lx - c.lx;
        const ndy = n.ly - c.ly;
        const ndz = n.lz - c.lz;
        if (ndx * ndx + ndy * ndy + ndz * ndz <= this.stainNeighborsRadiusSq) {
          n.stained = true;
          const stainedHex = n.layer === 0 ? COLOR_BLOOD_STAIN : COLOR_MEAT_BRIGHT;
          n.color = stainedHex;
          _tmpColor.setHex(stainedHex);
          this.mesh.setColorAt(j, _tmpColor);
        }
      }
    }

    if (actuallyCarved > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
    return actuallyCarved;
  }

  public reset() {
    this.aliveCount = this.cells.length;
    for (let i = 0; i < this.cells.length; i++) {
      const c = this.cells[i];
      c.alive = true;
      c.stained = false;
      c.color = c.origColor;
      _dummy.position.set(c.lx, c.ly, c.lz);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(this.sx * 0.995, this.sy * 0.995, this.sz * 0.995);
      _dummy.updateMatrix();
      this.mesh.setMatrixAt(i, _dummy.matrix);
      _tmpColor.setHex(c.origColor);
      this.mesh.setColorAt(i, _tmpColor);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  public dispose() {
    this.mesh.dispose();
  }
}

export interface NpcVoxelSet {
  head: VoxelBodyPart;
  torso: VoxelBodyPart;
  leftArm: VoxelBodyPart;
  rightArm: VoxelBodyPart;
  leftForearm: VoxelBodyPart;
  rightForearm: VoxelBodyPart;
  leftLeg: VoxelBodyPart;
  rightLeg: VoxelBodyPart;
  leftShin: VoxelBodyPart;
  rightShin: VoxelBodyPart;
  all: VoxelBodyPart[];
}

function makeCell(lx: number, ly: number, lz: number, color: number, layer: VoxelLayer): VoxelCell {
  return { lx, ly, lz, origColor: color, color, layer, alive: true, stained: false };
}

/** Head (5x5x5): outer skin/eyes/mustache/hair -> meat -> ivory skull -> brain core */
export function buildVoxelHead(profile: NpcProfile): VoxelBodyPart {
  const nx = 5, ny = 5, nz = 5;
  const sx = 0.056, sy = 0.059, sz = 0.056;
  const cells: VoxelCell[] = [];
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) {
      for (let z = 0; z < nz; z++) {
        const outer = x === 0 || x === nx - 1 || y === 0 || y === ny - 1 || z === 0 || z === nz - 1;
        let color = profile.skinColor;
        let layer: VoxelLayer = 0;
        if (outer) {
          if (z === 0 && y >= 1) color = COLOR_HAIR;
          else if (y === ny - 1) color = COLOR_HAIR;
          else if (z === nz - 1 && y === 3 && (x === 1 || x === 3)) color = COLOR_EYE;
          else if (profile.hasMustache && z === nz - 1 && y === 1 && x >= 1 && x <= 3) color = COLOR_HAIR;
        } else {
          // Inner skull & brain core!
          const deepCore = x === 2 && y === 2 && z === 2;
          if (deepCore || (y === 3 && z === 2 && x >= 1 && x <= 3)) {
            color = COLOR_BRAIN;
            layer = 1;
          } else {
            color = COLOR_BONE; // solid ivory skull around brain
            layer = 2;
          }
        }
        cells.push(makeCell((x - 2) * sx, (y - 2) * sy, (z - 2) * sz, color, layer));
      }
    }
  }
  return new VoxelBodyPart('head', cells, sx, sy, sz, 0, 0.145, 0);
}

/** Torso (6x7x4): outer coat/vest/belt/buckle/badge -> crimson meat -> white spine & ribcage */
export function buildVoxelTorso(profile: NpcProfile): VoxelBodyPart {
  const nx = 6, ny = 7, nz = 4;
  const sx = 0.078, sy = 0.084, sz = 0.068;
  const cells: VoxelCell[] = [];
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) {
      for (let z = 0; z < nz; z++) {
        const outer = x === 0 || x === nx - 1 || y === 0 || y === ny - 1 || z === 0 || z === nz - 1;
        let color = profile.coatColor;
        let layer: VoxelLayer = 0;
        if (outer) {
          if (y === 0) {
            color = z === nz - 1 && (x === 2 || x === 3) ? COLOR_BUCKLE : COLOR_BELT;
          } else if (z === nz - 1 && (x === 2 || x === 3) && y >= 1 && y <= 5) {
            color = profile.shirtColor;
          } else if ((profile.role === 'sheriff' || profile.role === 'deputy') && z === nz - 1 && x === 1 && y === 4) {
            color = COLOR_BADGE;
          } else if (profile.bandanaColor !== null && z === nz - 1 && y === 6 && x >= 1 && x <= 4) {
            color = profile.bandanaColor;
          }
        } else {
          // Volumetric interior: white spine + horizontal rib bars inside red meat!
          const isSpine = (x === 2 || x === 3) && z === 1;
          const isRib = (y === 2 || y === 4 || y === 5) && z === 2 && x >= 1 && x <= 4;
          if (isSpine || isRib) {
            color = COLOR_BONE;
            layer = 2;
          } else {
            color = (x + y + z) % 2 === 0 ? COLOR_MEAT_DARK : COLOR_MEAT_BRIGHT;
            layer = 1;
          }
        }
        cells.push(makeCell((x - 2.5) * sx, (y - 3) * sy, (z - 1.5) * sz, color, layer));
      }
    }
  }
  return new VoxelBodyPart('torso', cells, sx, sy, sz, 0, 0.285, 0);
}

/** Upper Arm (3x4x3): coat outer -> meat -> humerus bone core */
export function buildVoxelUpperArm(profile: NpcProfile): VoxelBodyPart {
  const nx = 3, ny = 4, nz = 3;
  const sx = 0.052, sy = 0.068, sz = 0.052;
  const cells: VoxelCell[] = [];
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) {
      for (let z = 0; z < nz; z++) {
        const isBone = x === 1 && z === 1;
        const color = isBone ? COLOR_BONE : profile.coatColor;
        const layer: VoxelLayer = isBone ? 2 : 0;
        cells.push(makeCell((x - 1) * sx, (y - 1.5) * sy, (z - 1) * sz, color, layer));
      }
    }
  }
  return new VoxelBodyPart('arm', cells, sx, sy, sz, 0, -0.13, 0);
}

/** Forearm + hand (3x4x3): coat upper, skin hand bottom, bone shaft inside */
export function buildVoxelForearm(profile: NpcProfile): VoxelBodyPart {
  const nx = 3, ny = 4, nz = 3;
  const sx = 0.047, sy = 0.072, sz = 0.047;
  const cells: VoxelCell[] = [];
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) {
      for (let z = 0; z < nz; z++) {
        const isBone = x === 1 && z === 1 && y >= 1;
        const color = isBone ? COLOR_BONE : y === 0 ? profile.skinColor : profile.coatColor;
        const layer: VoxelLayer = isBone ? 2 : 0;
        cells.push(makeCell((x - 1) * sx, (y - 1.5) * sy, (z - 1) * sz, color, layer));
      }
    }
  }
  return new VoxelBodyPart('arm', cells, sx, sy, sz, 0, -0.145, 0);
}

/** Thigh (3x5x3): pants outer -> meat/bone interior */
export function buildVoxelThigh(profile: NpcProfile): VoxelBodyPart {
  const nx = 3, ny = 5, nz = 3;
  const sx = 0.06, sy = 0.082, sz = 0.062;
  const cells: VoxelCell[] = [];
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) {
      for (let z = 0; z < nz; z++) {
        const isBone = x === 1 && z === 1;
        const isMeat = !isBone && (x === 1 || z === 1) && y >= 1 && y <= 3 && z === 1;
        const color = isBone ? COLOR_BONE : isMeat ? COLOR_MEAT_DARK : profile.pantsColor;
        const layer: VoxelLayer = isBone ? 2 : isMeat ? 1 : 0;
        cells.push(makeCell((x - 1) * sx, (y - 2) * sy, (z - 1) * sz, color, layer));
      }
    }
  }
  return new VoxelBodyPart('leg', cells, sx, sy, sz, 0, -0.195, 0);
}

/** Shin + boot (3x5x3): pants upper, boot lower, tibia bone shaft */
export function buildVoxelShin(profile: NpcProfile): VoxelBodyPart {
  const nx = 3, ny = 5, nz = 3;
  const sx = 0.056, sy = 0.098, sz = 0.062;
  const cells: VoxelCell[] = [];
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) {
      for (let z = 0; z < nz; z++) {
        const isBone = x === 1 && z === 1 && y >= 2;
        const isBoot = y <= 1;
        const color = isBone ? COLOR_BONE : isBoot ? COLOR_BOOT : profile.pantsColor;
        const layer: VoxelLayer = isBone ? 2 : 0;
        cells.push(makeCell((x - 1) * sx, (y - 2) * sy, (z - 1) * sz + (isBoot ? 0.014 : 0), color, layer));
      }
    }
  }
  return new VoxelBodyPart('leg', cells, sx, sy, sz, 0, -0.245, 0);
}
