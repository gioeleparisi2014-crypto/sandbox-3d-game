import * as THREE from 'three';
import type { FrontierTextures } from './textures';
import type { NpcProfile } from './npcData';
import type { HatStyle, PlayerAppearance } from './types';
import {
  buildVoxelHead,
  buildVoxelTorso,
  buildVoxelUpperArm,
  buildVoxelForearm,
  buildVoxelThigh,
  buildVoxelShin,
  type NpcVoxelSet,
} from './VoxelGore';

export interface HumanoidRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  torso: THREE.Mesh;
  headPivot: THREE.Group;
  hat: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftElbowPivot: THREE.Group;
  rightElbowPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  leftKneePivot: THREE.Group;
  rightKneePivot: THREE.Group;
  revolver: THREE.Group;
  deagle: THREE.Group;
  shotgun: THREE.Group;
  repeater: THREE.Group;
  revolverSlide: THREE.Object3D;
  revolverMag: THREE.Object3D;
  deagleSlide: THREE.Object3D;
  deagleMag: THREE.Object3D;
  shotgunPump: THREE.Object3D;
  repeaterBolt: THREE.Object3D;
  repeaterMag: THREE.Object3D;
  muzzleFlash: THREE.Group;
  voxelSet: NpcVoxelSet | null;
  hitMeshes: THREE.Object3D[];
  contactShadow: THREE.Mesh;
  headHitMesh: THREE.Object3D;
  torsoHitMesh: THREE.Object3D;
  armHitMesh: THREE.Object3D;
  legHitMesh: THREE.Object3D;
  hatColor: number;
}

export interface HorseRig {
  root: THREE.Group;
  body: THREE.Group;
  neckPivot: THREE.Group;
  tailPivot: THREE.Group;
  legs: THREE.Group[];
  saddleMount: THREE.Object3D;
  contactShadow: THREE.Mesh;
}

export function buildHatGroup(
  hatColor: number,
  isSheriff = false,
  style: HatStyle = 'cap',
): THREE.Group {
  const g = new THREE.Group();
  if (style === 'none') return g;

  const capMat = new THREE.MeshStandardMaterial({
    color: hatColor,
    roughness: style === 'helmet' ? 0.38 : 0.72,
    metalness: style === 'helmet' ? 0.25 : 0.06,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: isSheriff ? 0x3b82f6 : 0x181a1f,
    roughness: 0.45,
    metalness: isSheriff ? 0.6 : 0.1,
  });

  if (style === 'beanie') {
    const dome = new THREE.Mesh(new THREE.BoxGeometry(0.295, 0.14, 0.295), capMat);
    dome.position.y = 0.07;
    dome.castShadow = true;
    const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.055, 0.31), trimMat);
    cuff.position.y = 0.025;
    cuff.castShadow = true;
    g.add(dome, cuff);
  } else if (style === 'helmet') {
    const shell = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.17, 0.34), capMat);
    shell.position.y = 0.065;
    shell.castShadow = true;
    const rim = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.035, 0.36), trimMat);
    rim.position.y = 0.005;
    const mount = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.04), trimMat);
    mount.position.set(0, 0.095, 0.175);
    g.add(shell, rim, mount);
  } else if (style === 'fedora') {
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.024, 0.48), capMat);
    brim.position.y = 0.012;
    brim.castShadow = true;
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.15, 0.28), capMat);
    crown.position.y = 0.085;
    crown.castShadow = true;
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.032, 0.29), trimMat);
    band.position.y = 0.04;
    g.add(brim, crown, band);
  } else {
    // Modern cap dome / police tactical cap
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.11, 0.285), capMat);
    crown.position.y = 0.055;
    crown.castShadow = true;
    g.add(crown);

    // Forward-facing visor bill (+Z)
    const bill = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.024, 0.17), capMat);
    bill.position.set(0, 0.015, 0.18);
    bill.rotation.x = 0.12;
    bill.castShadow = true;
    g.add(bill);

    // Accent band / police badge emblem on front of cap
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.286, 0.024, 0.29), trimMat);
    band.position.y = 0.02;
    g.add(band);
  }

  if (isSheriff && style === 'cap') {
    const emblem = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, 0.048, 0.02),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.9, roughness: 0.2 }),
    );
    emblem.position.set(0, 0.068, 0.148);
    g.add(emblem);
  }

  return g;
}

// IMPORTANT WEAPON ORIENTATION:
// All weapons are built pointing FORWARD along +Z (barrel = +Z, sights/optic = +Y, grip = -Y).
// Mounted on rightElbowPivot with rotation.x = +Math.PI/2, when rightArmPivot aims forward (-Math.PI/2),
// the barrel points DEAD FORWARD downrange, sights face UP, and grip sits upright in the hand.

/** Glock 19 9mm tactical pistol (barrel +Z, sights +Y, grip -Y) */
export function buildRevolverGroup(): THREE.Group {
  const g = new THREE.Group();
  const slideMat = new THREE.MeshStandardMaterial({
    color: 0x262a30,
    metalness: 0.78,
    roughness: 0.28,
  });
  const polymerMat = new THREE.MeshStandardMaterial({
    color: 0x181a1e,
    roughness: 0.82,
    metalness: 0.08,
  });
  const sightMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.9,
  });

  // Polymer grip angled backward (-Z) & down (-Y)
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.125, 0.062), polymerMat);
  grip.position.set(0, -0.055, -0.015);
  grip.rotation.x = -0.24;
  g.add(grip);

  // Removable 15-round 9mm magazine inside grip
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.115, 0.048), slideMat);
  mag.position.set(0, -0.062, -0.016);
  mag.rotation.x = -0.24;
  mag.userData.baseY = -0.062;
  g.add(mag);

  // Lower polymer dust cover & tactical rail pointing forward (+Z)
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.036, 0.21), polymerMat);
  frame.position.set(0, 0.004, 0.07);
  g.add(frame);

  // Reciprocating steel Glock slide + rear serrations + front fiber sight
  const slideGroup = new THREE.Group();
  slideGroup.position.set(0, 0.038, 0.075);
  slideGroup.userData.baseZ = 0.075;
  const slide = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.046, 0.24), slideMat);
  slideGroup.add(slide);

  const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.014, 0.016), sightMat);
  frontSight.position.set(0, 0.028, 0.105);
  slideGroup.add(frontSight);
  const rearSight = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.013, 0.016), sightMat);
  rearSight.position.set(0, 0.028, -0.095);
  slideGroup.add(rearSight);
  g.add(slideGroup);

  // Trigger guard
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.03, 0.068), polymerMat);
  guard.position.set(0, -0.024, 0.055);
  g.add(guard);

  // Barrel muzzle tip (+Z)
  const muzzle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 0.032, 8).rotateX(Math.PI / 2),
    slideMat,
  );
  muzzle.position.set(0, 0.038, 0.205);
  g.add(muzzle);

  g.userData.slideMesh = slideGroup;
  g.userData.magMesh = mag;
  return g;
}

/** Desert Eagle .50 AE Chrome Semi-Auto Hand Cannon (barrel +Z, sights +Y, grip -Y) */
export function buildDeagleGroup(): THREE.Group {
  const g = new THREE.Group();
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xd0d7e2,
    metalness: 0.92,
    roughness: 0.18,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x16191e,
    roughness: 0.78,
    metalness: 0.15,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xd9a441,
    metalness: 0.88,
    roughness: 0.24,
  });
  const sightMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x16a34a,
    emissiveIntensity: 0.9,
  });

  // Heavy angled grip
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.135, 0.074), darkMat);
  grip.position.set(0, -0.062, -0.022);
  grip.rotation.x = -0.26;
  g.add(grip);

  // Removable .50 AE magazine
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.125, 0.056), goldMat);
  mag.position.set(0, -0.068, -0.022);
  mag.rotation.x = -0.26;
  mag.userData.baseY = -0.068;
  g.add(mag);

  // Frame + heavy picatinny rail
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.27), chromeMat);
  frame.position.set(0, 0.005, 0.095);
  g.add(frame);

  // Iconic massive fixed triangular barrel + vented rib
  const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.058, 0.28), chromeMat);
  barrel.position.set(0, 0.046, 0.135);
  g.add(barrel);

  // Muzzle bore ring
  const muzzle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.017, 0.017, 0.026, 10).rotateX(Math.PI / 2),
    darkMat,
  );
  muzzle.position.set(0, 0.046, 0.28);
  g.add(muzzle);

  // Heavy reciprocating rear slide
  const slideGroup = new THREE.Group();
  slideGroup.position.set(0, 0.046, 0.005);
  slideGroup.userData.baseZ = 0.005;
  const slideBody = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.06, 0.165), chromeMat);
  slideGroup.add(slideBody);
  const accentStrip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.012, 0.14), goldMat);
  accentStrip.position.set(0, -0.008, 0);
  slideGroup.add(accentStrip);
  const rearSight = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.016, 0.018), sightMat);
  rearSight.position.set(0, 0.036, -0.06);
  slideGroup.add(rearSight);
  g.add(slideGroup);

  // Front fiber optic sight
  const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.018, 0.02), sightMat);
  frontSight.position.set(0, 0.082, 0.245);
  g.add(frontSight);

  // Trigger guard
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.032, 0.075), darkMat);
  guard.position.set(0, -0.028, 0.058);
  g.add(guard);

  g.userData.slideMesh = slideGroup;
  g.userData.magMesh = mag;
  return g;
}

/** M870 Tactical Pump Shotgun (barrel +Z, sights +Y, grip -Y) */
export function buildShotgunGroup(): THREE.Group {
  const g = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x20242a, metalness: 0.85, roughness: 0.3 });
  const polymerMat = new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.82 });
  const sightMat = new THREE.MeshStandardMaterial({ color: 0xf97316, emissive: 0xea580c, emissiveIntensity: 0.7 });

  // Matte black tactical buttstock (-Z)
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.11, 0.28), polymerMat);
  stock.position.set(0, -0.02, -0.18);
  stock.rotation.x = -0.1;
  g.add(stock);

  // Receiver
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.082, 0.22), steelMat);
  receiver.position.set(0, 0.018, 0.04);
  g.add(receiver);

  // Pistol grip under receiver
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.11, 0.055), polymerMat);
  grip.position.set(0, -0.055, -0.03);
  grip.rotation.x = -0.32;
  g.add(grip);

  // Heavy steel barrel extending forward (+Z)
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.023, 0.62, 10).rotateX(Math.PI / 2),
    steelMat,
  );
  barrel.position.set(0, 0.04, 0.42);
  g.add(barrel);

  // Extended magazine tube underneath
  const magTube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018, 0.018, 0.56, 8).rotateX(Math.PI / 2),
    steelMat,
  );
  magTube.position.set(0, 0.0, 0.39);
  g.add(magTube);

  // Ribbed polymer pump slide
  const pump = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.058, 0.21), polymerMat);
  pump.position.set(0, -0.008, 0.32);
  pump.userData.baseZ = 0.32;
  g.add(pump);

  // High-vis ghost-ring front bead sight (+Y)
  const sight = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.022, 0.02), sightMat);
  sight.position.set(0, 0.072, 0.68);
  g.add(sight);

  g.userData.pumpMesh = pump;
  return g;
}

/** M4A1 Tactical Carbine Rifle (barrel +Z, optic +Y, grip -Y) */
export function buildRepeaterGroup(): THREE.Group {
  const g = new THREE.Group();
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x23272e, metalness: 0.84, roughness: 0.28 });
  const polyMat = new THREE.MeshStandardMaterial({ color: 0x171a1f, roughness: 0.78 });
  const tanMat = new THREE.MeshStandardMaterial({ color: 0x4b4a42, roughness: 0.76 });
  const lensMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.0 });

  // Collapsible buttstock (-Z)
  const buffer = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, 0.2, 8).rotateX(Math.PI / 2),
    metalMat,
  );
  buffer.position.set(0, 0.02, -0.15);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.125, 0.16), polyMat);
  stock.position.set(0, -0.01, -0.24);
  g.add(buffer, stock);

  // Upper/lower receiver
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.082, 0.24), metalMat);
  receiver.position.set(0, 0.018, 0.05);
  g.add(receiver);

  // Pistol grip
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.115, 0.054), polyMat);
  grip.position.set(0, -0.06, -0.02);
  grip.rotation.x = -0.3;
  g.add(grip);

  // Curved 30-round PMAG magazine
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.155, 0.072), tanMat);
  mag.position.set(0, -0.085, 0.11);
  mag.rotation.x = 0.22;
  mag.userData.baseY = -0.085;
  g.add(mag);

  // Reciprocating bolt / charging handle assembly
  const boltGroup = new THREE.Group();
  boltGroup.position.set(0.03, 0.032, 0.05);
  boltGroup.userData.baseZ = 0.05;
  const boltCarrier = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.024, 0.08), metalMat);
  const chargeHandle = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.014, 0.018), polyMat);
  chargeHandle.position.set(-0.028, 0.032, -0.105);
  boltGroup.add(boltCarrier, chargeHandle);
  g.add(boltGroup);

  // Quad-rail tactical handguard (+Z)
  const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.068, 0.30), tanMat);
  handguard.position.set(0, 0.02, 0.31);
  g.add(handguard);

  // Vertical foregrip
  const foregrip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.11, 0.036), polyMat);
  foregrip.position.set(0, -0.06, 0.35);
  g.add(foregrip);

  // Barrel & flash hider pointing forward (+Z)
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.017, 0.36, 8).rotateX(Math.PI / 2),
    metalMat,
  );
  barrel.position.set(0, 0.024, 0.56);
  const flashHider = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.02, 0.07, 8).rotateX(Math.PI / 2),
    metalMat,
  );
  flashHider.position.set(0, 0.024, 0.74);
  g.add(barrel, flashHider);

  // Holographic red-dot optic (+Y)
  const opticBody = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.052, 0.085), polyMat);
  opticBody.position.set(0, 0.085, 0.06);
  const opticLens = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.032, 0.01), lensMat);
  opticLens.position.set(0, 0.085, 0.104);
  g.add(opticBody, opticLens);

  g.userData.boltMesh = boltGroup;
  g.userData.magMesh = mag;
  return g;
}

function buildMuzzleFlashGroup(): THREE.Group {
  const g = new THREE.Group();
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xfff8d6,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0xff9b26,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const spike1 = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.09), flameMat);
  const spike2 = spike1.clone();
  spike2.rotation.z = Math.PI / 2;
  const spike3 = spike1.clone();
  spike3.rotation.z = Math.PI / 4;
  const spike4 = spike1.clone();
  spike4.rotation.z = -Math.PI / 4;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.24, 6).rotateX(Math.PI / 2), coreMat);
  cone.position.z = 0.1;
  g.add(spike1, spike2, spike3, spike4, cone);
  g.visible = false;
  return g;
}

// Invisible raycast-only hit material for NPCs so Three.js raycaster hits limb boxes
// while the real carveable volumetric 3D voxel body parts render underneath.
const INVISIBLE_HIT_MAT = new THREE.MeshBasicMaterial({
  transparent: true,
  opacity: 0,
  depthWrite: false,
  colorWrite: false,
});

export function buildHumanoidRig(
  profile: NpcProfile,
  contactShadowTex: THREE.CanvasTexture,
  entityId: number,
  isPlayer = false,
  appearance?: PlayerAppearance,
): HumanoidRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  bodyPivot.position.y = 0.92;
  root.add(bodyPivot);

  const coatMat = new THREE.MeshStandardMaterial({ color: profile.coatColor, roughness: 0.86 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: profile.shirtColor, roughness: 0.9 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: profile.pantsColor, roughness: 0.88 });
  const skinMat = new THREE.MeshStandardMaterial({ color: profile.skinColor, roughness: 0.72 });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x261a12, roughness: 0.62, metalness: 0.08 });
  const beltMat = new THREE.MeshStandardMaterial({ color: 0x3b2416, roughness: 0.55 });
  const buckleMat = new THREE.MeshStandardMaterial({ color: 0xc8a148, metalness: 0.86, roughness: 0.25 });

  // For NPCs, render true carveable volumetric 3D voxel body parts (skin/clothes -> meat/brain -> skull/ribs/bones).
  // Keep raycast hit boxes active using INVISIBLE_HIT_MAT so every limb can be individually shot and carved.
  let voxelSet: NpcVoxelSet | null = null;
  if (!isPlayer) {
    const vHead = buildVoxelHead(profile);
    const vTorso = buildVoxelTorso(profile);
    const vLeftArm = buildVoxelUpperArm(profile);
    const vRightArm = buildVoxelUpperArm(profile);
    const vLeftForearm = buildVoxelForearm(profile);
    const vRightForearm = buildVoxelForearm(profile);
    const vLeftLeg = buildVoxelThigh(profile);
    const vRightLeg = buildVoxelThigh(profile);
    const vLeftShin = buildVoxelShin(profile);
    const vRightShin = buildVoxelShin(profile);
    voxelSet = {
      head: vHead,
      torso: vTorso,
      leftArm: vLeftArm,
      rightArm: vRightArm,
      leftForearm: vLeftForearm,
      rightForearm: vRightForearm,
      leftLeg: vLeftLeg,
      rightLeg: vRightLeg,
      leftShin: vLeftShin,
      rightShin: vRightShin,
      all: [vHead, vTorso, vLeftArm, vRightArm, vLeftForearm, vRightForearm, vLeftLeg, vRightLeg, vLeftShin, vRightShin],
    };
  }

  const bodyMat = isPlayer ? coatMat : INVISIBLE_HIT_MAT;
  const headMat = isPlayer ? skinMat : INVISIBLE_HIT_MAT;
  const limbCoatMat = isPlayer ? coatMat : INVISIBLE_HIT_MAT;
  const limbSkinMat = isPlayer ? skinMat : INVISIBLE_HIT_MAT;
  const limbPantsMat = isPlayer ? pantsMat : INVISIBLE_HIT_MAT;
  const castSolid = isPlayer;

  // Torso (primary silhouette / hit box)
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.47, 0.59, 0.275), bodyMat);
  torso.position.y = 0.285;
  torso.castShadow = castSolid;
  torso.receiveShadow = castSolid;
  torso.userData = { npcId: entityId, zone: 'torso', voxelKey: 'torso' };
  bodyPivot.add(torso);
  if (voxelSet) bodyPivot.add(voxelSet.torso.mesh);

  if (isPlayer) {
    // Inner shirt front panel
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.44, 0.275), shirtMat);
    vest.position.set(0, 0.3, 0.0);
    bodyPivot.add(vest);

    // Coat tails
    const coatTail = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.28, 0.27), coatMat);
    coatTail.position.set(0, -0.05, -0.01);
    coatTail.castShadow = true;
    bodyPivot.add(coatTail);

    // Leather gun belt + brass buckle
    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.49, 0.075, 0.29), beltMat);
    belt.position.y = 0.02;
    bodyPivot.add(belt);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.075, 0.04), buckleMat);
    buckle.position.set(0, 0.02, 0.145);
    bodyPivot.add(buckle);
  }

  // Holster on right hip
  const holster = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.22, 0.12), beltMat);
  holster.position.set(0.26, -0.09, 0.02);
  holster.rotation.z = -0.14;
  bodyPivot.add(holster);

  // Sheriff star badge (kept visible outside voxel chest for instant silhouette read)
  if (isPlayer && (profile.role === 'sheriff' || profile.role === 'deputy')) {
    const badge = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.045, 0.02, 6),
      new THREE.MeshStandardMaterial({ color: 0xe6c15a, metalness: 0.92, roughness: 0.2 }),
    );
    badge.rotation.x = Math.PI / 2;
    badge.position.set(-0.12, 0.42, 0.145);
    bodyPivot.add(badge);
  }

  // Bandana scarf
  if (profile.bandanaColor !== null) {
    const bandana = new THREE.Mesh(
      new THREE.ConeGeometry(0.18, 0.22, 6),
      new THREE.MeshStandardMaterial({ color: profile.bandanaColor, roughness: 0.9 }),
    );
    bandana.rotation.x = Math.PI;
    bandana.position.set(0, 0.56, 0.085);
    bandana.scale.set(1.1, 1.0, 0.72);
    bodyPivot.add(bandana);
  }

  // Head pivot
  const headPivot = new THREE.Group();
  headPivot.position.y = 0.62;
  bodyPivot.add(headPivot);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.285, 0.30, 0.285), headMat);
  head.position.y = 0.145;
  head.castShadow = castSolid;
  head.userData = { npcId: entityId, zone: 'head', voxelKey: 'head' };
  headPivot.add(head);
  if (voxelSet) headPivot.add(voxelSet.head.mesh);

  if (isPlayer) {
    // Eyes
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x161412, roughness: 0.3 });
    const lEye = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.02), eyeMat);
    lEye.position.set(-0.06, 0.17, 0.135);
    const rEye = lEye.clone();
    rEye.position.x = 0.06;
    headPivot.add(lEye, rEye);

    // Mustache
    if (profile.hasMustache && !appearance?.hasMask) {
      const stache = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.038, 0.035),
        new THREE.MeshStandardMaterial({ color: 0x2e2118, roughness: 0.92 }),
      );
      stache.position.set(0, 0.085, 0.135);
      headPivot.add(stache);
    }

    // Tactical face mask / gaiter
    if (appearance?.hasMask) {
      const maskMat = new THREE.MeshStandardMaterial({ color: appearance.maskColor, roughness: 0.85 });
      const mask = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.13, 0.30), maskMat);
      mask.position.set(0, 0.068, 0.008);
      mask.castShadow = true;
      headPivot.add(mask);
    }
  }

  // Detachable Headgear (Cap / Beanie / Helmet / Fedora / None)
  const hat = buildHatGroup(
    profile.hatColor,
    profile.role === 'sheriff',
    appearance?.hatStyle ?? 'cap',
  );
  hat.position.y = 0.295;
  hat.userData = { npcId: entityId, zone: 'head', voxelKey: 'head' };
  headPivot.add(hat);

  // Arms (upper arm -> elbow pivot -> forearm + hand)
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.31, 0.52, 0);
  bodyPivot.add(leftArmPivot);
  const lUpper = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.275, 0.16), limbCoatMat);
  lUpper.position.y = -0.13;
  lUpper.castShadow = castSolid;
  lUpper.userData = { npcId: entityId, zone: 'arm', voxelKey: 'leftArm' };
  leftArmPivot.add(lUpper);
  if (voxelSet) leftArmPivot.add(voxelSet.leftArm.mesh);

  const leftElbowPivot = new THREE.Group();
  leftElbowPivot.position.set(0, -0.26, 0);
  leftArmPivot.add(leftElbowPivot);
  const lForearmHit = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.29, 0.145), limbCoatMat);
  lForearmHit.position.y = -0.145;
  lForearmHit.castShadow = castSolid;
  lForearmHit.userData = { npcId: entityId, zone: 'arm', voxelKey: 'leftForearm' };
  leftElbowPivot.add(lForearmHit);
  if (voxelSet) {
    leftElbowPivot.add(voxelSet.leftForearm.mesh);
  } else {
    const lElbowCap = new THREE.Mesh(new THREE.BoxGeometry(0.138, 0.08, 0.138), coatMat);
    const lHand = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), limbSkinMat);
    lHand.position.y = -0.27;
    leftElbowPivot.add(lElbowCap, lHand);
  }

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.31, 0.52, 0);
  bodyPivot.add(rightArmPivot);
  const rUpper = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.275, 0.16), limbCoatMat);
  rUpper.position.y = -0.13;
  rUpper.castShadow = castSolid;
  rUpper.userData = { npcId: entityId, zone: 'arm', voxelKey: 'rightArm' };
  rightArmPivot.add(rUpper);
  if (voxelSet) rightArmPivot.add(voxelSet.rightArm.mesh);

  const rightElbowPivot = new THREE.Group();
  rightElbowPivot.position.set(0, -0.26, 0);
  rightArmPivot.add(rightElbowPivot);
  const rForearmHit = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.29, 0.145), limbCoatMat);
  rForearmHit.position.y = -0.145;
  rForearmHit.castShadow = castSolid;
  rForearmHit.userData = { npcId: entityId, zone: 'arm', voxelKey: 'rightForearm' };
  rightElbowPivot.add(rForearmHit);
  if (voxelSet) {
    rightElbowPivot.add(voxelSet.rightForearm.mesh);
  } else {
    const rElbowCap = new THREE.Mesh(new THREE.BoxGeometry(0.138, 0.08, 0.138), coatMat);
    const rHand = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), limbSkinMat);
    rHand.position.y = -0.27;
    rightElbowPivot.add(rElbowCap, rHand);
  }

  // Glock 19 Semi-Auto held in right hand (moves with right elbow!)
  const revolver = buildRevolverGroup();
  revolver.position.set(0, -0.28, 0.08);
  revolver.rotation.x = Math.PI / 2;
  revolver.visible = isPlayer || profile.armed;
  rightElbowPivot.add(revolver);

  // Desert Eagle .50 Semi-Auto Hand Cannon
  const deagle = buildDeagleGroup();
  deagle.position.set(0, -0.28, 0.09);
  deagle.rotation.x = Math.PI / 2;
  deagle.visible = false;
  rightElbowPivot.add(deagle);

  // M870 Tactical Pump Shotgun & M4A1 Semi-Auto Carbine
  const shotgun = buildShotgunGroup();
  shotgun.position.set(0, -0.28, 0.14);
  shotgun.rotation.x = Math.PI / 2;
  shotgun.visible = false;
  rightElbowPivot.add(shotgun);

  const repeater = buildRepeaterGroup();
  repeater.position.set(0, -0.28, 0.14);
  repeater.rotation.x = Math.PI / 2;
  repeater.visible = false;
  rightElbowPivot.add(repeater);

  // Starburst 3D muzzle flash attached to rightElbowPivot (positioned dynamically at active barrel tip)
  const muzzleFlash = buildMuzzleFlashGroup();
  muzzleFlash.position.set(0, -0.49, 0.12);
  muzzleFlash.rotation.x = Math.PI / 2;
  rightElbowPivot.add(muzzleFlash);

  // Legs (thigh -> knee pivot -> shin + boot)
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.12, 0.0, 0);
  bodyPivot.add(leftLegPivot);
  const lThigh = new THREE.Mesh(new THREE.BoxGeometry(0.185, 0.415, 0.19), limbPantsMat);
  lThigh.position.y = -0.195;
  lThigh.castShadow = castSolid;
  lThigh.userData = { npcId: entityId, zone: 'leg', voxelKey: 'leftLeg' };
  leftLegPivot.add(lThigh);
  if (voxelSet) leftLegPivot.add(voxelSet.leftLeg.mesh);

  const leftKneePivot = new THREE.Group();
  leftKneePivot.position.set(0, -0.39, 0);
  leftLegPivot.add(leftKneePivot);
  const lShinHit = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.50, 0.21), limbPantsMat);
  lShinHit.position.y = -0.245;
  lShinHit.castShadow = castSolid;
  lShinHit.userData = { npcId: entityId, zone: 'leg', voxelKey: 'leftShin' };
  leftKneePivot.add(lShinHit);
  if (voxelSet) {
    leftKneePivot.add(voxelSet.leftShin.mesh);
  } else {
    const lKneeCap = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.17), pantsMat);
    const lBoot = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.25), bootMat);
    lBoot.position.set(0, -0.42, 0.035);
    lBoot.castShadow = true;
    leftKneePivot.add(lKneeCap, lBoot);
  }

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.12, 0.0, 0);
  bodyPivot.add(rightLegPivot);
  const rThigh = new THREE.Mesh(new THREE.BoxGeometry(0.185, 0.415, 0.19), limbPantsMat);
  rThigh.position.y = -0.195;
  rThigh.castShadow = castSolid;
  rThigh.userData = { npcId: entityId, zone: 'leg', voxelKey: 'rightLeg' };
  rightLegPivot.add(rThigh);
  if (voxelSet) rightLegPivot.add(voxelSet.rightLeg.mesh);

  const rightKneePivot = new THREE.Group();
  rightKneePivot.position.set(0, -0.39, 0);
  rightLegPivot.add(rightKneePivot);
  const rShinHit = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.50, 0.21), limbPantsMat);
  rShinHit.position.y = -0.245;
  rShinHit.castShadow = castSolid;
  rShinHit.userData = { npcId: entityId, zone: 'leg', voxelKey: 'rightShin' };
  rightKneePivot.add(rShinHit);
  if (voxelSet) {
    rightKneePivot.add(voxelSet.rightShin.mesh);
  } else {
    const rKneeCap = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.17), pantsMat);
    const rBoot = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.25), bootMat);
    rBoot.position.set(0, -0.42, 0.035);
    rBoot.castShadow = true;
    rightKneePivot.add(rKneeCap, rBoot);
  }

  const hitMeshes: THREE.Object3D[] = [
    head,
    torso,
    lUpper,
    rUpper,
    lForearmHit,
    rForearmHit,
    lThigh,
    rThigh,
    lShinHit,
    rShinHit,
  ];

  // Ground contact shadow
  const shadowGeo = new THREE.PlaneGeometry(1.15, 1.15);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.45,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.y = 0.03;
  root.add(contactShadow);

  return {
    root,
    bodyPivot,
    torso,
    headPivot,
    hat,
    leftArmPivot,
    rightArmPivot,
    leftElbowPivot,
    rightElbowPivot,
    leftLegPivot,
    rightLegPivot,
    leftKneePivot,
    rightKneePivot,
    revolver,
    deagle,
    shotgun,
    repeater,
    revolverSlide: revolver.userData.slideMesh as THREE.Object3D,
    revolverMag: revolver.userData.magMesh as THREE.Object3D,
    deagleSlide: deagle.userData.slideMesh as THREE.Object3D,
    deagleMag: deagle.userData.magMesh as THREE.Object3D,
    shotgunPump: shotgun.userData.pumpMesh as THREE.Object3D,
    repeaterBolt: repeater.userData.boltMesh as THREE.Object3D,
    repeaterMag: repeater.userData.magMesh as THREE.Object3D,
    muzzleFlash,
    voxelSet,
    hitMeshes,
    contactShadow,
    headHitMesh: head,
    torsoHitMesh: torso,
    armHitMesh: rUpper,
    legHitMesh: rThigh,
    hatColor: profile.hatColor,
  };
}

export function buildHorseRig(contactShadowTex: THREE.CanvasTexture): HorseRig {
  // Modern rideable Tactical Quad Bike / ATV (reuses HorseRig interface for seamless physics)
  const root = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1e2530, metalness: 0.65, roughness: 0.34 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xea580c, metalness: 0.35, roughness: 0.4 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x6b7280, metalness: 0.85, roughness: 0.28 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.92 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.85 });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xe0f2fe,
    emissiveIntensity: 2.2,
  });
  const tailLightMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 1.8,
  });

  const body = new THREE.Group();
  body.position.y = 0.66;
  root.add(body);

  // Chassis & fenders
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.38, 1.85), bodyMat);
  chassis.position.y = 0.05;
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  body.add(chassis);

  // Front orange hood fairing
  const hood = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.24, 0.72), accentMat);
  hood.position.set(0, 0.28, 0.56);
  hood.rotation.x = 0.16;
  hood.castShadow = true;
  body.add(hood);

  // Rear rack & orange trim
  const rearFender = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.14, 0.62), accentMat);
  rearFender.position.set(0, 0.28, -0.62);
  body.add(rearFender);

  // Cushioned rider seat
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.22, 0.92), seatMat);
  seat.position.set(0, 0.36, -0.05);
  body.add(seat);

  // Twin chrome exhaust pipes
  for (const ex of [-0.26, 0.26]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.52, 8).rotateX(Math.PI / 2), metalMat);
    pipe.position.set(ex, 0.06, -0.92);
    body.add(pipe);
  }

  // Twin LED headlights & red taillight
  for (const hx of [-0.28, 0.28]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.06), headlightMat);
    hl.position.set(hx, 0.24, 0.93);
    body.add(hl);
  }
  const tailLight = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 0.06), tailLightMat);
  tailLight.position.set(0, 0.24, -0.93);
  body.add(tailLight);

  const saddleMount = new THREE.Object3D();
  saddleMount.position.set(0, 0.56, -0.08);
  body.add(saddleMount);

  // Steering column / handlebars (neckPivot)
  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, 0.38, 0.5);
  body.add(neckPivot);

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.42, 8), metalMat);
  stem.position.set(0, 0.18, 0);
  stem.rotation.x = -0.25;
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.88, 8).rotateZ(Math.PI / 2), rubberMat);
  bar.position.set(0, 0.38, -0.05);
  const dash = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.12), bodyMat);
  dash.position.set(0, 0.42, 0.02);
  neckPivot.add(stem, bar, dash);

  // Tiny rear whip antenna (tailPivot)
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0.36, 0.32, -0.82);
  body.add(tailPivot);
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 0.65, 6), metalMat);
  antenna.position.y = 0.32;
  tailPivot.add(antenna);

  // 4 chunky rotating ATV tires (stored in legs[] so engine rotates them smoothly!)
  const wheelPositions: [number, number][] = [
    [-0.58, 0.64],
    [0.58, 0.64],
    [-0.58, -0.64],
    [0.58, -0.64],
  ];
  const legs: THREE.Group[] = [];
  for (const [wx, wz] of wheelPositions) {
    const wp = new THREE.Group();
    wp.position.set(wx, -0.28, wz);
    const tire = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.38, 0.28, 14).rotateZ(Math.PI / 2),
      rubberMat,
    );
    tire.castShadow = true;
    const rim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.2, 0.30, 8).rotateZ(Math.PI / 2),
      metalMat,
    );
    wp.add(tire, rim);
    body.add(wp);
    legs.push(wp);
  }

  const shadowGeo = new THREE.PlaneGeometry(1.9, 2.5);
  shadowGeo.rotateX(-Math.PI / 2);
  const contactShadow = new THREE.Mesh(
    shadowGeo,
    new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.5,
    }),
  );
  contactShadow.position.y = 0.04;
  root.add(contactShadow);

  return { root, body, neckPivot, tailPivot, legs, saddleMount, contactShadow };
}

export interface BuildingColliderDef {
  cx: number;
  cy: number;
  cz: number;
  hx: number;
  hy: number;
  hz: number;
}

export interface BuiltBuilding {
  group: THREE.Group;
  collider: BuildingColliderDef;
  lanternLights: THREE.PointLight[];
}

export function buildFrontierBuilding(
  opts: {
    x: number;
    y: number;
    z: number;
    width: number;
    height: number;
    depth: number;
    facingX: number; // +1 faces +X (east), -1 faces -X (west)
    wallColor: number;
    trimColor: number;
    signTex: THREE.CanvasTexture;
    hasBalcony?: boolean;
    hasPorch?: boolean;
    isJail?: boolean;
  },
  tex: FrontierTextures,
): BuiltBuilding {
  const group = new THREE.Group();
  group.position.set(opts.x, opts.y, opts.z);
  const rotY = opts.facingX > 0 ? Math.PI / 2 : -Math.PI / 2;
  group.rotation.y = rotY;

  const lanternLights: THREE.PointLight[] = [];

  const wallMat = new THREE.MeshStandardMaterial({
    map: tex.woodAlbedo,
    bumpMap: tex.woodBump,
    bumpScale: 0.03,
    color: opts.wallColor,
    roughness: 0.78,
    metalness: 0.08,
  });
  const trimSteelMat = new THREE.MeshStandardMaterial({
    map: tex.woodDarkAlbedo,
    color: opts.trimColor,
    roughness: 0.45,
    metalness: 0.55,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x262b32,
    roughness: 0.85,
    metalness: 0.2,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x7aa4c4,
    emissive: 0x3b6e94,
    emissiveIntensity: 0.32,
    roughness: 0.12,
    metalness: 0.65,
  });

  // Main building volume (front faces +Z in local space)
  const main = new THREE.Mesh(
    new THREE.BoxGeometry(opts.width, opts.height, opts.depth),
    wallMat,
  );
  main.position.y = opts.height / 2;
  main.castShadow = true;
  main.receiveShadow = true;
  group.add(main);

  // Modern flat-roof parapet fascia
  const parapetH = opts.hasBalcony ? 2.1 : 1.4;
  const facade = new THREE.Mesh(
    new THREE.BoxGeometry(opts.width + 0.28, parapetH, 0.42),
    wallMat,
  );
  facade.position.set(0, opts.height + parapetH / 2 - 0.1, opts.depth / 2 - 0.1);
  facade.castShadow = true;
  group.add(facade);

  // Brushed steel roof coping trim
  const cornice = new THREE.Mesh(
    new THREE.BoxGeometry(opts.width + 0.5, 0.28, 0.6),
    trimSteelMat,
  );
  cornice.position.set(0, opts.height + parapetH - 0.05, opts.depth / 2 - 0.04);
  group.add(cornice);

  // Roof cap
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(opts.width + 0.35, 0.26, opts.depth + 0.2),
    roofMat,
  );
  roof.position.set(0, opts.height + 0.06, -0.05);
  roof.receiveShadow = true;
  group.add(roof);

  // Modern aluminum-framed storefront sign
  const signW = Math.min(opts.width * 0.8, 7.2);
  const sign = new THREE.Mesh(
    new THREE.BoxGeometry(signW, signW * 0.28, 0.16),
    new THREE.MeshStandardMaterial({ map: opts.signTex, roughness: 0.42, metalness: 0.35 }),
  );
  sign.position.set(0, opts.height + parapetH * 0.34, opts.depth / 2 + 0.2);
  group.add(sign);

  // Modern aluminum & glass double entrance door
  const doorW = 1.75;
  const doorH = 2.55;
  const doorFrame = new THREE.Mesh(
    new THREE.BoxGeometry(doorW + 0.28, doorH + 0.22, 0.2),
    trimSteelMat,
  );
  doorFrame.position.set(0, doorH / 2 + 0.18, opts.depth / 2 + 0.05);
  group.add(doorFrame);

  const doorInset = new THREE.Mesh(
    new THREE.BoxGeometry(doorW, doorH, 0.14),
    glassMat,
  );
  doorInset.position.set(0, doorH / 2 + 0.18, opts.depth / 2 + 0.12);
  group.add(doorInset);

  // Center mullion bar on double doors
  const doorMullion = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, doorH, 0.18),
    trimSteelMat,
  );
  doorMullion.position.set(0, doorH / 2 + 0.18, opts.depth / 2 + 0.14);
  group.add(doorMullion);

  // Tinted storefront windows
  const winCount = Math.max(2, Math.floor(opts.width / 3.8));
  for (let i = 0; i < winCount; i++) {
    const wx = -opts.width * 0.34 + (i / Math.max(1, winCount - 1)) * (opts.width * 0.68);
    if (Math.abs(wx) < 1.55) continue;
    const win = new THREE.Mesh(new THREE.BoxGeometry(1.55, 1.7, 0.16), glassMat);
    win.position.set(wx, 1.95, opts.depth / 2 + 0.06);
    group.add(win);

    // Steel security bars on Police PD windows
    if (opts.isJail) {
      const barMat = new THREE.MeshStandardMaterial({ color: 0x3b4450, metalness: 0.85, roughness: 0.32 });
      for (const bx of [-0.42, 0, 0.42]) {
        const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 1.7, 6), barMat);
        bar.position.set(wx + bx, 1.95, opts.depth / 2 + 0.16);
        group.add(bar);
      }
    }

    if (opts.hasBalcony) {
      const upWin = win.clone();
      upWin.position.y = opts.height - 1.55;
      group.add(upWin);
    }
  }

  // Modern concrete sidewalk apron & flat steel canopy
  if (opts.hasPorch !== false) {
    const porchD = 2.6;
    const concreteDeck = new THREE.Mesh(
      new THREE.BoxGeometry(opts.width + 0.8, 0.24, porchD),
      new THREE.MeshStandardMaterial({ color: 0x8d939b, roughness: 0.92 }),
    );
    concreteDeck.position.set(0, 0.12, opts.depth / 2 + porchD / 2);
    concreteDeck.receiveShadow = true;
    group.add(concreteDeck);

    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(opts.width + 0.9, 0.18, porchD + 0.2),
      trimSteelMat,
    );
    canopy.position.set(0, opts.hasBalcony ? 3.55 : 3.45, opts.depth / 2 + porchD / 2);
    canopy.castShadow = true;
    group.add(canopy);

    const postCount = 4;
    for (let i = 0; i < postCount; i++) {
      const px = -opts.width / 2 + (i / (postCount - 1)) * opts.width;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.45, 0.16), trimSteelMat);
      post.position.set(px, 1.72, opts.depth / 2 + porchD - 0.18);
      post.castShadow = true;
      group.add(post);
    }

    // Sleek steel safety rail on upper deck
    if (opts.hasBalcony) {
      const railTop = new THREE.Mesh(
        new THREE.BoxGeometry(opts.width + 0.6, 0.09, 0.1),
        trimSteelMat,
      );
      railTop.position.set(0, 4.45, opts.depth / 2 + porchD - 0.16);
      group.add(railTop);
      for (let i = -3; i <= 3; i++) {
        const bal = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.9, 0.06), trimSteelMat);
        bal.position.set(i * (opts.width / 7), 4.0, opts.depth / 2 + porchD - 0.16);
        group.add(bal);
      }
    }

    // Cool-white LED canopy fixture (emissive + PointLight)
    const ledColor = opts.isJail ? 0x6ea8ff : 0xeaf2ff;
    const ledStrip = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.08, 0.24),
      new THREE.MeshStandardMaterial({
        color: ledColor,
        emissive: ledColor,
        emissiveIntensity: 1.8,
        roughness: 0.2,
      }),
    );
    ledStrip.position.set(0, 3.34, opts.depth / 2 + porchD - 0.35);
    group.add(ledStrip);

    const pLight = new THREE.PointLight(ledColor, 4.2, 16, 1.6);
    pLight.position.set(0, 3.1, opts.depth / 2 + porchD);
    group.add(pLight);
    lanternLights.push(pLight);
  }

  // World-axis-aligned collider box matching rotated building main volume
  const collider: BuildingColliderDef = {
    cx: opts.x,
    cy: opts.y + opts.height / 2,
    cz: opts.z,
    hx: opts.depth / 2,
    hy: opts.height / 2,
    hz: opts.width / 2,
  };

  return { group, collider, lanternLights };
}

export function buildWaterTower(x: number, y: number, z: number, tex: FrontierTextures): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.72, roughness: 0.4 });
  const tankMat = new THREE.MeshStandardMaterial({ map: tex.woodAlbedo, color: 0xd1d5db, roughness: 0.55 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.5 });

  const legSpread = 1.9;
  for (const [lx, lz] of [
    [-legSpread, -legSpread],
    [legSpread, -legSpread],
    [-legSpread, legSpread],
    [legSpread, legSpread],
  ]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 7.8, 8), steelMat);
    leg.position.set(lx, 3.8, lz);
    leg.rotation.z = lx > 0 ? 0.08 : -0.08;
    leg.rotation.x = lz > 0 ? -0.08 : 0.08;
    leg.castShadow = true;
    g.add(leg);
  }
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 3.8, 16), tankMat);
  tank.position.y = 9.65;
  tank.castShadow = true;
  g.add(tank);

  const stripe = new THREE.Mesh(new THREE.CylinderGeometry(2.43, 2.43, 0.65, 16), stripeMat);
  stripe.position.y = 9.75;
  g.add(stripe);

  const roof = new THREE.Mesh(new THREE.ConeGeometry(2.65, 1.5, 16), steelMat);
  roof.position.y = 12.25;
  roof.castShadow = true;
  g.add(roof);

  return g;
}

export function buildWindmill(x: number, y: number, z: number, _tex: FrontierTextures): { group: THREE.Group; blades: THREE.Group } {
  // Modern steel radio/cell tower with rotating radar dish!
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x9ca3af, metalness: 0.78, roughness: 0.35 });
  const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45 });
  const beaconMat = new THREE.MeshStandardMaterial({ color: 0xff4444, emissive: 0xff0000, emissiveIntensity: 2.5 });

  for (const [lx, lz] of [
    [-1.0, -1.0],
    [1.0, -1.0],
    [-1.0, 1.0],
    [1.0, 1.0],
  ]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 13, 6), steelMat);
    leg.position.set(lx * 0.65, 6.4, lz * 0.65);
    leg.rotation.z = lx > 0 ? 0.08 : -0.08;
    leg.rotation.x = lz > 0 ? -0.08 : 0.08;
    leg.castShadow = true;
    g.add(leg);
  }
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.22, 4.5, 8), redMat);
  mast.position.y = 14.5;
  g.add(mast);

  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), beaconMat);
  beacon.position.y = 16.9;
  g.add(beacon);

  const blades = new THREE.Group();
  blades.position.set(0, 12.6, 0);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.65, 0.16), steelMat);
    panel.position.set(Math.sin(a) * 1.15, 0, Math.cos(a) * 1.15);
    panel.rotation.y = a;
    blades.add(panel);
  }
  g.add(blades);

  return { group: g, blades };
}

export interface SedanRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  lowerMesh: THREE.Mesh;
  cabinMesh: THREE.Mesh;
  windowsMesh: THREE.Mesh;
  paintMat: THREE.MeshStandardMaterial;
  baseColorHex: number;
  wheels: THREE.Object3D[];
}

export function buildSedanRig(
  x: number,
  y: number,
  z: number,
  rotY: number,
): SedanRig {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  root.rotation.y = rotY;

  const palette = [0x1f2937, 0xd1d5db, 0x991b1b, 0x1e3a8a, 0x065f46, 0x374151, 0xb45309];
  const baseColorHex = palette[Math.abs(Math.round(x * 3 + z * 7)) % palette.length];
  const paintMat = new THREE.MeshStandardMaterial({ color: baseColorHex, metalness: 0.55, roughness: 0.32 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.9, roughness: 0.15 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.92 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x9ca3af, metalness: 0.85, roughness: 0.25 });
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe0f2fe, emissiveIntensity: 0.85 });
  const tlMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xb91c1c, emissiveIntensity: 0.9 });

  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  // Local origin centered vertically on collider box (halfHeight = 0.68 -> ground at y = -0.68)
  const lowerMesh = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.68, 4.3), paintMat);
  lowerMesh.position.y = 0.04;
  lowerMesh.castShadow = true;
  lowerMesh.receiveShadow = true;
  bodyGroup.add(lowerMesh);

  const cabinMesh = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.58, 2.2), paintMat);
  cabinMesh.position.set(0, 0.64, -0.22);
  cabinMesh.castShadow = true;
  bodyGroup.add(cabinMesh);

  const windowsMesh = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.42, 2.02), glassMat);
  windowsMesh.position.set(0, 0.63, -0.22);
  bodyGroup.add(windowsMesh);

  for (const hx of [-0.66, 0.66]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.08), hlMat);
    hl.position.set(hx, 0.1, 2.16);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.08), tlMat);
    tl.position.set(hx, 0.1, -2.16);
    bodyGroup.add(hl, tl);
  }

  const wheels: THREE.Object3D[] = [];
  for (const [wx, wz] of [
    [-0.96, 1.32],
    [0.96, 1.32],
    [-0.96, -1.32],
    [0.96, -1.32],
  ]) {
    const wp = new THREE.Group();
    wp.position.set(wx, -0.3, wz);
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.24, 12).rotateZ(Math.PI / 2), tireMat);
    tire.castShadow = true;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.26, 8).rotateZ(Math.PI / 2), rimMat);
    wp.add(tire, rim);
    root.add(wp);
    wheels.push(wp);
  }
  return { root, bodyGroup, lowerMesh, cabinMesh, windowsMesh, paintMat, baseColorHex, wheels };
}

export function buildCoveredWagon(x: number, y: number, z: number, rotY: number, _tex: FrontierTextures): THREE.Group {
  return buildSedanRig(x, y + 0.68, z, rotY).root;
}

export function buildUrbanTree(heightScale = 1): THREE.Group {
  const g = new THREE.Group();
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b4036, roughness: 0.92 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x2f5f35, roughness: 0.88 });
  const leafLightMat = new THREE.MeshStandardMaterial({ color: 0x3f7842, roughness: 0.86 });

  const trunkH = 2.6 * heightScale;
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16 * heightScale, 0.24 * heightScale, trunkH, 7),
    trunkMat,
  );
  trunk.position.y = trunkH / 2;
  trunk.castShadow = true;
  g.add(trunk);

  const canopy1 = new THREE.Mesh(new THREE.DodecahedronGeometry(1.45 * heightScale, 1), leafMat);
  canopy1.position.set(0, trunkH + 1.0 * heightScale, 0);
  canopy1.scale.set(1.1, 0.88, 1.05);
  canopy1.castShadow = true;
  g.add(canopy1);

  const canopy2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.95 * heightScale, 0), leafLightMat);
  canopy2.position.set(0.45 * heightScale, trunkH + 1.55 * heightScale, 0.25 * heightScale);
  g.add(canopy2);

  return g;
}

export function buildSkyscraper(
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  depth: number,
  accentHex = 0x3b6e9c,
  towerTint = 0x2a3340,
): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: towerTint,
    roughness: 0.32,
    metalness: 0.55,
  });
  const glassBandMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    emissive: accentHex,
    emissiveIntensity: 0.26,
    roughness: 0.14,
    metalness: 0.72,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x4b5563,
    roughness: 0.5,
    metalness: 0.7,
  });

  const main = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), bodyMat);
  main.position.y = height / 2;
  main.castShadow = true;
  main.receiveShadow = true;
  g.add(main);

  // Horizontal glass curtain-wall window bands
  const floors = Math.max(3, Math.floor(height / 4.2));
  const bandGeo = new THREE.BoxGeometry(width + 0.16, 1.65, depth + 0.16);
  for (let i = 1; i < floors; i++) {
    const band = new THREE.Mesh(bandGeo, glassBandMat);
    band.position.y = i * (height / floors);
    g.add(band);
  }

  // Rooftop mechanical penthouse & parapet crown
  const crown = new THREE.Mesh(new THREE.BoxGeometry(width + 0.5, 0.9, depth + 0.5), steelMat);
  crown.position.y = height + 0.45;
  g.add(crown);

  const mech = new THREE.Mesh(new THREE.BoxGeometry(width * 0.45, 2.8, depth * 0.45), steelMat);
  mech.position.y = height + 1.8;
  g.add(mech);

  if (height > 32) {
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.28, 7.5, 6), steelMat);
    spire.position.y = height + 6.5;
    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xef4444 }),
    );
    beacon.position.y = height + 10.4;
    g.add(spire, beacon);
  }

  return g;
}

export function buildShippingContainer(
  x: number,
  y: number,
  z: number,
  rotY: number,
  colorHex: number,
): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.62,
    metalness: 0.42,
  });
  const box = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.6, 6.8), mat);
  box.position.y = 1.3;
  box.castShadow = true;
  box.receiveShadow = true;
  g.add(box);

  // Steel corner frame trim
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.48, metalness: 0.72 });
  const endCap1 = new THREE.Mesh(new THREE.BoxGeometry(2.68, 2.68, 0.14), trimMat);
  endCap1.position.set(0, 1.3, 3.38);
  const endCap2 = endCap1.clone();
  endCap2.position.z = -3.38;
  g.add(endCap1, endCap2);
  return g;
}

export function buildJerseyBarrier(x: number, y: number, z: number, rotY: number): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  const mat = new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.9 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.42, 0.68), mat);
  base.position.y = 0.21;
  base.castShadow = true;
  const top = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.56, 0.36), mat);
  top.position.y = 0.68;
  top.castShadow = true;
  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(2.82, 0.12, 0.38),
    new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.7 }),
  );
  stripe.position.y = 0.88;
  g.add(base, top, stripe);
  return g;
}

export function buildHitchingPost(x: number, y: number, z: number, _rotY = 0, _tex: FrontierTextures): THREE.Group {
  // Modern LED street lamp post
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x262b33, metalness: 0.78, roughness: 0.38 });
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xfde68a,
    emissiveIntensity: 1.8,
  });

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 5.2, 8), poleMat);
  pole.position.y = 2.6;
  pole.castShadow = true;
  g.add(pole);

  const armDir = x < 0 ? 1 : -1;
  const arm = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.1, 0.12), poleMat);
  arm.position.set(armDir * 0.5, 5.15, 0);
  g.add(arm);

  const fixture = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.1, 0.24), lampMat);
  fixture.position.set(armDir * 0.95, 5.08, 0);
  g.add(fixture);

  return g;
}

export function buildCampfire(x: number, y: number, z: number): { group: THREE.Group; light: THREE.PointLight; flames: THREE.Mesh[] } {
  // Modern metal burn barrel
  const g = new THREE.Group();
  g.position.set(x, y, z);

  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x2c3036, metalness: 0.72, roughness: 0.6 });
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 1.05, 12), barrelMat);
  barrel.position.y = 0.52;
  barrel.castShadow = true;
  g.add(barrel);

  const flames: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const f = new THREE.Mesh(
      new THREE.ConeGeometry(0.26 - i * 0.05, 0.72 + i * 0.1, 6),
      new THREE.MeshBasicMaterial({
        color: i === 0 ? 0xff7a1a : i === 1 ? 0xffb32c : 0xfff0a0,
        transparent: true,
        opacity: 0.85,
      }),
    );
    f.position.set((i - 1) * 0.08, 1.25, (i % 2 - 0.5) * 0.08);
    g.add(f);
    flames.push(f);
  }

  const light = new THREE.PointLight(0xff8a2b, 9, 22, 1.5);
  light.position.y = 1.65;
  g.add(light);

  return { group: g, light, flames };
}
