import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { HumanoidRig } from './models';
import type { HitZone } from './types';

export type LimbName =
  | 'torso'
  | 'head'
  | 'leftArm'
  | 'rightArm'
  | 'leftForearm'
  | 'rightForearm'
  | 'leftLeg'
  | 'rightLeg'
  | 'leftShin'
  | 'rightShin';

interface RagdollPart {
  name: LimbName;
  body: RAPIER.RigidBody;
  wrapper: THREE.Group;
  pivot: THREE.Object3D;
  origParent: THREE.Object3D;
  origPos: THREE.Vector3;
  origRot: THREE.Euler;
}

interface ConeLimit {
  parent: RagdollPart;
  part: RagdollPart;
  maxSwingRad: number;
  maxTwistRad: number;
  stiffness: number;
  damping: number;
}

// Ragdoll limbs live in group 0x0002 and collide ONLY with group 0x0001 (default terrain/props/buildings = 0xFFFF).
// Prevents violent self-collision explosions while keeping full terrain, barrel, crate, and wall collisions.
const RAGDOLL_COLLISION_GROUPS = (0x0002 << 16) | 0x0001;

// Reusable scratch math (zero GC per frame)
const _wp = new THREE.Vector3();
const _wq = new THREE.Quaternion();
const _offset = new THREE.Vector3();
const _qParent = new THREE.Quaternion();
const _qChild = new THREE.Quaternion();
const _qRel = new THREE.Quaternion();
const _qInvParent = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _swingAxis = new THREE.Vector3();
const _upWorld = new THREE.Vector3(0, 1, 0);
const _torsoUp = new THREE.Vector3();
const _torque = new THREE.Vector3();
const _wParent = new THREE.Vector3();
const _wChild = new THREE.Vector3();
const _relAngVel = new THREE.Vector3();
const _swingQuat = new THREE.Quaternion();
const _twistQuat = new THREE.Quaternion();
const _twistInv = new THREE.Quaternion();
const _proj = new THREE.Vector3();
const _downTarget = new THREE.Vector3();
const _limbDir = new THREE.Vector3();
const _braceTorque = new THREE.Vector3();
const _targetWorld = new THREE.Vector3();
const _limbPos = new THREE.Vector3();
const _woundPos = new THREE.Vector3();
const _desiredDir = new THREE.Vector3();
const _stepFwd = new THREE.Vector3();
const _torsoRight = new THREE.Vector3();

function readQuat(r: RAPIER.Rotation, out: THREE.Quaternion): THREE.Quaternion {
  return out.set(r.x, r.y, r.z, r.w);
}

function readVec(v: RAPIER.Vector, out: THREE.Vector3): THREE.Vector3 {
  return out.set(v.x, v.y, v.z);
}

/**
 * Articulated 10-body Rapier3D ragdoll with:
 *  - Hard solver-enforced 3-axis CONE joints (GenericImpulseJoint with locked linear axes & AngX/AngY/AngZ limits)
 *    on neck, shoulders, and hips (NO spherical joints)
 *  - Native RevoluteImpulseJoint angular limits on elbows (forward-only) and knees (backward-only)
 *  - Soft circular swing-twist rounding so diagonal corners form a true smooth cone
 *  - Simple Euphoria active-ragdoll reflexes (stumble balance, falling arm brace,
 *    locational hit-zone clutching, elbow/knee bending, injured writhing, and full limp death)
 */
export class ArticulatedRagdoll {
  public readonly parts: Record<LimbName, RagdollPart>;
  public readonly partList: RagdollPart[];
  public readonly joints: RAPIER.ImpulseJoint[] = [];
  private elbowJointL!: RAPIER.RevoluteImpulseJoint;
  private elbowJointR!: RAPIER.RevoluteImpulseJoint;
  private kneeJointL!: RAPIER.RevoluteImpulseJoint;
  private kneeJointR!: RAPIER.RevoluteImpulseJoint;
  private coneLimits: ConeLimit[] = [];
  private world: RAPIER.World;
  private scene: THREE.Scene;
  private age = 0;
  private hitZone: HitZone | 'blast' = 'torso';
  private impactDir = new THREE.Vector3(0, 0, 1);
  private muscleTone = 1.0;
  private stridePhase: number;
  private painPhase: number;
  private deadMotorsRelaxed = false;
  private syncedWhileSleeping = false;
  public disposed = false;

  constructor(
    world: RAPIER.World,
    scene: THREE.Scene,
    rig: HumanoidRig,
    baseVelocity: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 },
    hitZone: HitZone | 'blast' = 'torso',
    impactDir?: { x: number; y: number; z: number },
  ) {
    this.world = world;
    this.scene = scene;
    this.hitZone = hitZone;
    this.stridePhase = Math.random() * Math.PI * 2;
    this.painPhase = Math.random() * Math.PI * 2;
    if (impactDir) {
      this.impactDir.set(impactDir.x, 0, impactDir.z);
      if (this.impactDir.lengthSq() > 1e-4) this.impactDir.normalize();
      else this.impactDir.set(0, 0, 1);
    }
    this.muscleTone = hitZone === 'head' ? 0.55 : hitZone === 'blast' ? 0.72 : 1.0;

    rig.root.updateMatrixWorld(true);
    rig.contactShadow.visible = false;

    const createPart = (
      name: LimbName,
      pivot: THREE.Object3D,
      localCenterOffsetY: number,
      colliderDesc: RAPIER.ColliderDesc,
      mass: number,
      angDamp: number,
    ): RagdollPart => {
      const origParent = pivot.parent!;
      const origPos = pivot.position.clone();
      const origRot = pivot.rotation.clone();

      pivot.getWorldPosition(_wp);
      pivot.getWorldQuaternion(_wq);

      _offset.set(0, localCenterOffsetY, 0).applyQuaternion(_wq);
      const cx = _wp.x + _offset.x;
      const cy = _wp.y + _offset.y;
      const cz = _wp.z + _offset.z;

      const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(cx, cy, cz)
        .setRotation({ x: _wq.x, y: _wq.y, z: _wq.z, w: _wq.w })
        .setLinvel(baseVelocity.x, baseVelocity.y, baseVelocity.z)
        .setLinearDamping(0.32)
        .setAngularDamping(angDamp)
        .setCanSleep(true);
      const body = world.createRigidBody(bodyDesc);

      colliderDesc
        .setMass(mass)
        .setFriction(0.76)
        .setRestitution(0.14)
        .setCollisionGroups(RAGDOLL_COLLISION_GROUPS);
      world.createCollider(colliderDesc, body);

      const wrapper = new THREE.Group();
      wrapper.position.set(cx, cy, cz);
      wrapper.quaternion.copy(_wq);
      scene.add(wrapper);

      wrapper.add(pivot);
      pivot.position.set(0, -localCenterOffsetY, 0);
      pivot.rotation.set(0, 0, 0);

      return { name, body, wrapper, pivot, origParent, origPos, origRot };
    };

    // Detach DISTAL child limbs FIRST, then mid limbs, then torso (bodyPivot)
    const head = createPart('head', rig.headPivot, 0.14, RAPIER.ColliderDesc.ball(0.16), 6.0, 1.3);
    const leftForearm = createPart('leftForearm', rig.leftElbowPivot, -0.14, RAPIER.ColliderDesc.capsule(0.085, 0.068), 2.2, 1.05);
    const rightForearm = createPart('rightForearm', rig.rightElbowPivot, -0.14, RAPIER.ColliderDesc.capsule(0.085, 0.068), 2.2, 1.05);
    const leftShin = createPart('leftShin', rig.leftKneePivot, -0.24, RAPIER.ColliderDesc.capsule(0.16, 0.085), 5.0, 1.15);
    const rightShin = createPart('rightShin', rig.rightKneePivot, -0.24, RAPIER.ColliderDesc.capsule(0.16, 0.085), 5.0, 1.15);

    const leftArm = createPart('leftArm', rig.leftArmPivot, -0.13, RAPIER.ColliderDesc.capsule(0.075, 0.075), 3.0, 1.15);
    const rightArm = createPart('rightArm', rig.rightArmPivot, -0.13, RAPIER.ColliderDesc.capsule(0.075, 0.075), 3.0, 1.15);
    const leftLeg = createPart('leftLeg', rig.leftLegPivot, -0.195, RAPIER.ColliderDesc.capsule(0.115, 0.09), 7.0, 1.25);
    const rightLeg = createPart('rightLeg', rig.rightLegPivot, -0.195, RAPIER.ColliderDesc.capsule(0.115, 0.09), 7.0, 1.25);
    const torso = createPart('torso', rig.bodyPivot, 0.28, RAPIER.ColliderDesc.cuboid(0.23, 0.29, 0.13), 26.0, 1.1);

    this.parts = {
      torso,
      head,
      leftArm,
      rightArm,
      leftForearm,
      rightForearm,
      leftLeg,
      rightLeg,
      leftShin,
      rightShin,
    };
    this.partList = [
      torso,
      head,
      leftArm,
      rightArm,
      leftForearm,
      rightForearm,
      leftLeg,
      rightLeg,
      leftShin,
      rightShin,
    ];

    // Helper for anatomical revolute hinge joints around local X axis
    const makeHinge = (
      parent: RAPIER.RigidBody,
      child: RAPIER.RigidBody,
      anchorA: { x: number; y: number; z: number },
      anchorB: { x: number; y: number; z: number },
      minRad: number,
      maxRad: number,
    ): RAPIER.RevoluteImpulseJoint => {
      const data = RAPIER.JointData.revolute(anchorA, anchorB, { x: 1, y: 0, z: 0 });
      const joint = world.createImpulseJoint(data, parent, child, true) as RAPIER.RevoluteImpulseJoint;
      joint.setContactsEnabled(false);
      if (typeof joint.setLimits === 'function') {
        joint.setLimits(minRad, maxRad);
      }
      this.joints.push(joint);
      return joint;
    };

    // Helper for hard solver-enforced 3-axis CONE joints (NO spherical joints!):
    // Uses GenericImpulseJoint with LinX/LinY/LinZ locked and exact AngX/AngY/AngZ solver limits.
    const makeConeJoint = (
      parent: RAPIER.RigidBody,
      child: RAPIER.RigidBody,
      anchorA: { x: number; y: number; z: number },
      anchorB: { x: number; y: number; z: number },
      minX: number,
      maxX: number,
      minY: number,
      maxY: number,
      minZ: number,
      maxZ: number,
    ): RAPIER.ImpulseJoint => {
      const lockedLinear =
        RAPIER.JointAxesMask.LinX | RAPIER.JointAxesMask.LinY | RAPIER.JointAxesMask.LinZ;
      const data = RAPIER.JointData.generic(anchorA, anchorB, { x: 1, y: 0, z: 0 }, lockedLinear);
      const joint = world.createImpulseJoint(data, parent, child, true);
      joint.setContactsEnabled(false);
      // Apply exact solver-enforced cone angular limits via Rapier's RawImpulseJointSet
      const rawSet = (joint as unknown as {
        rawSet?: {
          jointSetLimits?: (handle: number, axis: RAPIER.JointAxis, min: number, max: number) => void;
        };
      }).rawSet;
      if (rawSet && typeof rawSet.jointSetLimits === 'function') {
        rawSet.jointSetLimits(joint.handle, RAPIER.JointAxis.AngX, minX, maxX);
        rawSet.jointSetLimits(joint.handle, RAPIER.JointAxis.AngY, minY, maxY);
        rawSet.jointSetLimits(joint.handle, RAPIER.JointAxis.AngZ, minZ, maxZ);
      }
      this.joints.push(joint);
      return joint;
    };

    // 1. NECK: Hard 3-axis cone joint (nod forward/back, turn left/right, tilt ear-to-shoulder)
    makeConeJoint(
      torso.body,
      head.body,
      { x: 0, y: 0.34, z: 0 },
      { x: 0, y: -0.14, z: 0 },
      -0.68, 0.58, // pitch X
      -0.82, 0.82, // twist Y
      -0.55, 0.55, // roll Z
    );

    // 2. SHOULDERS: Hard asymmetric 3-axis cone joints (raise wide outward & forward, block backward snap)
    makeConeJoint(
      torso.body,
      leftArm.body,
      { x: -0.31, y: 0.24, z: 0 },
      { x: 0, y: 0.13, z: 0 },
      -2.10, 0.85, // pitch X
      -0.95, 0.95, // twist Y
      -1.65, 0.45, // roll Z (outward left)
    );
    makeConeJoint(
      torso.body,
      rightArm.body,
      { x: 0.31, y: 0.24, z: 0 },
      { x: 0, y: 0.13, z: 0 },
      -2.10, 0.85, // pitch X
      -0.95, 0.95, // twist Y
      -0.45, 1.65, // roll Z (outward right)
    );

    // 3. ELBOWS: Native Revolute joints bending FORWARD ONLY (-2.25 rad curl to +0.08 rad straight)
    this.elbowJointL = makeHinge(
      leftArm.body,
      leftForearm.body,
      { x: 0, y: -0.13, z: 0 },
      { x: 0, y: 0.14, z: 0 },
      -2.25,
      0.08,
    );
    this.elbowJointR = makeHinge(
      rightArm.body,
      rightForearm.body,
      { x: 0, y: -0.13, z: 0 },
      { x: 0, y: 0.14, z: 0 },
      -2.25,
      0.08,
    );

    // 4. HIPS: Hard asymmetric 3-axis cone joints (forward lift, slight back kick, outward splits)
    makeConeJoint(
      torso.body,
      leftLeg.body,
      { x: -0.12, y: -0.28, z: 0 },
      { x: 0, y: 0.195, z: 0 },
      -1.55, 0.58, // pitch X
      -0.62, 0.62, // twist Y
      -0.92, 0.25, // roll Z (outward left)
    );
    makeConeJoint(
      torso.body,
      rightLeg.body,
      { x: 0.12, y: -0.28, z: 0 },
      { x: 0, y: 0.195, z: 0 },
      -1.55, 0.58, // pitch X
      -0.62, 0.62, // twist Y
      -0.25, 0.92, // roll Z (outward right)
    );

    // 5. KNEES: Native Revolute HINGE joints bending BACKWARD ONLY (-0.08 rad straight to +2.25 rad curl)
    this.kneeJointL = makeHinge(
      leftLeg.body,
      leftShin.body,
      { x: 0, y: -0.195, z: 0 },
      { x: 0, y: 0.24, z: 0 },
      -0.08,
      2.25,
    );
    this.kneeJointR = makeHinge(
      rightLeg.body,
      rightShin.body,
      { x: 0, y: -0.195, z: 0 },
      { x: 0, y: 0.24, z: 0 },
      -0.08,
      2.25,
    );

    // Soft circular swing-twist rounding on cone joints so diagonal corners feel like a true smooth cone
    this.coneLimits = [
      { parent: torso, part: head, maxSwingRad: 0.70, maxTwistRad: 0.84, stiffness: 36, damping: 4.0 },
      { parent: torso, part: leftArm, maxSwingRad: 1.75, maxTwistRad: 0.96, stiffness: 20, damping: 2.5 },
      { parent: torso, part: rightArm, maxSwingRad: 1.75, maxTwistRad: 0.96, stiffness: 20, damping: 2.5 },
      { parent: torso, part: leftLeg, maxSwingRad: 1.48, maxTwistRad: 0.62, stiffness: 22, damping: 2.8 },
      { parent: torso, part: rightLeg, maxSwingRad: 1.48, maxTwistRad: 0.62, stiffness: 22, damping: 2.8 },
    ];
  }

  public setHitZone(zone: HitZone | 'blast', dir?: { x: number; y: number; z: number }) {
    this.hitZone = zone;
    if (dir) {
      this.impactDir.set(dir.x, 0, dir.z);
      if (this.impactDir.lengthSq() > 1e-4) this.impactDir.normalize();
      else this.impactDir.set(0, 0, 1);
    }
    this.muscleTone = zone === 'head' ? 0.55 : zone === 'blast' ? 0.72 : 1.0;
    this.age = 0;
    this.deadMotorsRelaxed = false;
    this.syncedWhileSleeping = false;
    for (const p of this.partList) p.body.wakeUp();
  }

  public getAge(): number {
    return this.age;
  }

  public get torsoBody(): RAPIER.RigidBody {
    return this.parts.torso.body;
  }

  public getTorsoPosition(out: THREE.Vector3 = new THREE.Vector3()): THREE.Vector3 {
    const t = this.parts.torso.body.translation();
    return out.set(t.x, t.y, t.z);
  }

  public getTorsoSpeed(): number {
    const v = this.parts.torso.body.linvel();
    return Math.hypot(v.x, v.y, v.z);
  }

  public getTorsoVelocity(out: THREE.Vector3 = new THREE.Vector3()): THREE.Vector3 {
    const v = this.parts.torso.body.linvel();
    return out.set(v.x, v.y, v.z);
  }

  public getHeadVelocity(out: THREE.Vector3 = new THREE.Vector3()): THREE.Vector3 {
    const v = this.parts.head.body.linvel();
    return out.set(v.x, v.y, v.z);
  }

  public getHeadPosition(out: THREE.Vector3 = new THREE.Vector3()): THREE.Vector3 {
    const t = this.parts.head.body.translation();
    return out.set(t.x, t.y, t.z);
  }

  public isSleeping(): boolean {
    for (let i = 0; i < this.partList.length; i++) {
      if (!this.partList[i].body.isSleeping()) return false;
    }
    return true;
  }

  public applyImpulseToZone(
    zone: HitZone | 'blast',
    ix: number,
    iy: number,
    iz: number,
  ) {
    if (this.disposed) return;
    this.hitZone = zone;
    this.syncedWhileSleeping = false;

    if (zone === 'blast') {
      for (const p of this.partList) {
        p.body.wakeUp();
        const factor =
          p.name === 'torso'
            ? 0.45
            : p.name === 'head'
              ? 0.14
              : p.name === 'leftForearm' || p.name === 'rightForearm'
                ? 0.05
                : p.name === 'leftShin' || p.name === 'rightShin'
                  ? 0.09
                  : 0.1;
        const jx = (Math.random() - 0.5) * 45;
        const jz = (Math.random() - 0.5) * 45;
        p.body.applyImpulse(
          { x: ix * factor + jx, y: iy * factor + 22, z: iz * factor + jz },
          true,
        );
      }
      return;
    }

    const targetName: LimbName =
      zone === 'head'
        ? 'head'
        : zone === 'arm'
          ? 'rightArm'
          : zone === 'leg'
            ? (Math.random() < 0.5 ? 'leftLeg' : 'rightLeg')
            : 'torso';

    const target = this.parts[targetName];
    target.body.wakeUp();
    target.body.applyImpulse({ x: ix * 0.45, y: iy * 0.35, z: iz * 0.45 }, true);

    if (targetName !== 'torso') {
      this.parts.torso.body.wakeUp();
      this.parts.torso.body.applyImpulse({ x: ix * 0.24, y: iy * 0.18, z: iz * 0.24 }, true);
      this.parts.torso.body.applyTorqueImpulse(
        { x: (Math.random() - 0.5) * 18, y: (Math.random() - 0.5) * 24, z: (Math.random() - 0.5) * 18 },
        true,
      );
    } else {
      this.parts.torso.body.applyTorqueImpulse(
        { x: iz * 0.042, y: (Math.random() - 0.5) * 18, z: -ix * 0.042 },
        true,
      );
    }
  }

  /**
   * Runs every frame: enforces swing-twist cone joint limits + simple Euphoria active ragdoll muscles.
   */
  public update(dt: number, alive: boolean, elapsed: number, groundY?: number) {
    if (this.disposed) return;
    this.age += dt;
    // Completely skip solver/torque work once a dead ragdoll has settled to sleep
    if (!alive && this.deadMotorsRelaxed && this.isSleeping()) {
      return;
    }
    const clampedDt = Math.min(dt, 0.033);

    const torsoBody = this.parts.torso.body;
    readQuat(torsoBody.rotation(), _qParent);
    _qInvParent.copy(_qParent).invert();
    readVec(torsoBody.angvel(), _wParent);

    // 1. Always enforce anatomical cone & twist limits on all ball-socket joints (alive OR dead!)
    for (const limit of this.coneLimits) {
      readQuat(limit.parent.body.rotation(), _qRel);
      _qInvParent.copy(_qRel).invert();
      readVec(limit.parent.body.angvel(), _wParent);
      readQuat(limit.part.body.rotation(), _qChild);
      readVec(limit.part.body.angvel(), _wChild);

      // Relative rotation from parent bone to child limb
      _qRel.copy(_qInvParent).multiply(_qChild).normalize();
      if (_qRel.w < 0) {
        _qRel.set(-_qRel.x, -_qRel.y, -_qRel.z, -_qRel.w);
      }

      // Swing-twist decomposition around limb Y axis (0, 1, 0)
      _proj.set(0, _qRel.y, 0);
      _twistQuat.set(0, _qRel.y, 0, _qRel.w);
      const twistLen = _twistQuat.length();
      if (twistLen > 1e-5) {
        _twistQuat.normalize();
      } else {
        _twistQuat.set(0, 0, 0, 1);
      }
      _twistInv.copy(_twistQuat).invert();
      _swingQuat.copy(_qRel).multiply(_twistInv).normalize();

      const swingAngle = 2 * Math.acos(Math.min(1, Math.abs(_swingQuat.w)));
      const twistAngle = 2 * Math.acos(Math.min(1, Math.abs(_twistQuat.w)));

      // Re-read parent orientation for transforming swing/twist axis into world space
      readQuat(limit.parent.body.rotation(), _qInvParent);

      _torque.set(0, 0, 0);
      if (swingAngle > limit.maxSwingRad) {
        const excess = swingAngle - limit.maxSwingRad;
        _swingAxis.set(_swingQuat.x, _swingQuat.y, _swingQuat.z);
        if (_swingAxis.lengthSq() > 1e-6) {
          _swingAxis.normalize().applyQuaternion(_qInvParent);
          _torque.addScaledVector(_swingAxis, -excess * limit.stiffness);
        }
      }
      if (twistAngle > limit.maxTwistRad) {
        const excess = twistAngle - limit.maxTwistRad;
        _axis.set(0, _twistQuat.y >= 0 ? 1 : -1, 0).applyQuaternion(_qInvParent);
        _torque.addScaledVector(_axis, -excess * limit.stiffness * 0.85);
      }

      // Soft joint damping prevents oscillations
      if (_torque.lengthSq() > 1e-6) {
        _relAngVel.copy(_wChild).sub(_wParent);
        _torque.addScaledVector(_relAngVel, -limit.damping);
        const maxT = 140;
        if (_torque.lengthSq() > maxT * maxT) _torque.setLength(maxT);
        limit.part.body.applyTorqueImpulse(
          { x: _torque.x * clampedDt, y: _torque.y * clampedDt, z: _torque.z * clampedDt },
          true,
        );
      }
    }

    // 2. Simple Euphoria Active-Ragdoll Muscles (dead NPCs relax completely!)
    const setHingeMotor = (joint: RAPIER.RevoluteImpulseJoint, target: number, stiff: number, damp: number) => {
      if (typeof joint.configureMotorPosition === 'function') {
        joint.configureMotorPosition(target, stiff, damp);
      }
    };

    const applyLimbPitchMuscle = (
      part: RagdollPart,
      targetPitchRad: number,
      stiffness: number,
      damping: number,
      dtSec: number,
      refPart: RagdollPart = this.parts.torso,
    ) => {
      if (stiffness <= 0) return;
      readQuat(refPart.body.rotation(), _qRel);
      readVec(refPart.body.angvel(), _wParent);
      readQuat(part.body.rotation(), _qChild);
      readVec(part.body.angvel(), _wChild);
      // Desired limb orientation = refPart orientation * pitch around local X axis
      _axis.set(1, 0, 0);
      _swingQuat.setFromAxisAngle(_axis, targetPitchRad);
      _qRel.multiply(_swingQuat);
      // Shortest-arc error quaternion qErr = qTarget * inv(qCurrent)
      _twistInv.copy(_qChild).invert();
      _twistQuat.copy(_qRel).multiply(_twistInv).normalize();
      if (_twistQuat.w < 0) {
        _twistQuat.set(-_twistQuat.x, -_twistQuat.y, -_twistQuat.z, -_twistQuat.w);
      }
      const errAngle = 2 * Math.acos(Math.min(1, Math.abs(_twistQuat.w)));
      _torque.set(0, 0, 0);
      if (errAngle > 0.01) {
        _swingAxis.set(_twistQuat.x, _twistQuat.y, _twistQuat.z);
        if (_swingAxis.lengthSq() > 1e-6) {
          _swingAxis.normalize();
          _torque.addScaledVector(_swingAxis, errAngle * stiffness);
        }
      }
      _relAngVel.copy(_wChild).sub(_wParent);
      _torque.addScaledVector(_relAngVel, -damping);
      const maxT = 44;
      if (_torque.lengthSq() > maxT * maxT) _torque.setLength(maxT);
      part.body.applyTorqueImpulse(
        { x: _torque.x * dtSec, y: _torque.y * dtSec, z: _torque.z * dtSec },
        true,
      );
    };

    // 3D directional PD aiming helper: points a limb's local axis smoothly toward a world direction vector
    const aimLimbDir = (
      part: RagdollPart,
      localAxisX: number,
      localAxisY: number,
      localAxisZ: number,
      targetDir: THREE.Vector3,
      strength: number,
      damp: number,
      dtSec: number,
      maxTorque = 52,
    ) => {
      if (strength <= 0.05 || targetDir.lengthSq() < 1e-5) return;
      readQuat(part.body.rotation(), _qChild);
      readVec(part.body.angvel(), _wChild);
      _limbDir.set(localAxisX, localAxisY, localAxisZ).applyQuaternion(_qChild).normalize();
      _desiredDir.copy(targetDir).normalize();
      _braceTorque.crossVectors(_limbDir, _desiredDir);
      const dot = THREE.MathUtils.clamp(_limbDir.dot(_desiredDir), -1, 1);
      // Strengthen torque cleanly when limb is past 90 degrees from target
      const boost = dot < 0 ? 1.45 : 1.0;
      _torque.copy(_braceTorque).multiplyScalar(strength * boost);
      _torque.addScaledVector(_wChild, -damp);
      if (_torque.lengthSq() > maxTorque * maxTorque) _torque.setLength(maxTorque);
      part.body.applyTorqueImpulse(
        { x: _torque.x * dtSec, y: _torque.y * dtSec, z: _torque.z * dtSec },
        true,
      );
    };

    if (!alive) {
      // Rapid neuromuscular failure -> complete dead-weight flaccidity (GTA 4 / RDR2 limp death!)
      this.muscleTone = Math.max(0, this.muscleTone - clampedDt * 8.5);
      if (!this.deadMotorsRelaxed) {
        setHingeMotor(this.elbowJointL, 0, 0, 0.22);
        setHingeMotor(this.elbowJointR, 0, 0, 0.22);
        setHingeMotor(this.kneeJointL, 0, 0, 0.26);
        setHingeMotor(this.kneeJointR, 0, 0, 0.26);
        this.deadMotorsRelaxed = true;
      }
      return;
    }
    this.deadMotorsRelaxed = false;

    // Fade neuromuscular muscle tone realistically while stunned/hit
    const toneDecay = this.hitZone === 'head' ? 1.35 : this.hitZone === 'blast' ? 0.55 : 0.16;
    const minConsciousTone = this.hitZone === 'head' ? 0.08 : 0.28;
    this.muscleTone = Math.max(minConsciousTone, this.muscleTone - clampedDt * toneDecay);
    const tone = this.muscleTone;

    const torsoPos = torsoBody.translation();
    const linVel = torsoBody.linvel();
    const speed = Math.hypot(linVel.x, linVel.z);
    _torsoUp.copy(_upWorld).applyQuaternion(_qParent);
    _torsoRight.set(1, 0, 0).applyQuaternion(_qParent);
    const uprightDot = _torsoUp.y; // 1 = standing upright, 0 = flat on ground
    const heightAboveGround = groundY !== undefined ? torsoPos.y - groundY : 0.9;
    const isFalling =
      (linVel.y < -1.15 && heightAboveGround < 2.1) ||
      (uprightDot < 0.68 && this.age < 1.9);

    // Phase A: Inverted-Pendulum Active Balance & Reactive Euphoria Stagger Stepping
    if (
      this.age < 1.35 &&
      tone > 0.24 &&
      this.hitZone !== 'blast' &&
      this.hitZone !== 'head' &&
      uprightDot > 0.35
    ) {
      const balanceFade = (1 - this.age / 1.35) * tone;
      // Predictive lean correction: resist tipping & gently bias upright toward incoming fall momentum
      const velTiltX = THREE.MathUtils.clamp(-linVel.z * 0.045, -0.25, 0.25);
      const velTiltZ = THREE.MathUtils.clamp(linVel.x * 0.045, -0.25, 0.25);
      _targetWorld.set(velTiltZ, 1.0, velTiltX).normalize();
      _axis.crossVectors(_torsoUp, _targetWorld);
      const balanceStrength = this.hitZone === 'leg' ? 18 : 34;
      readVec(torsoBody.angvel(), _wParent);
      _torque.set(
        _axis.x * balanceStrength * balanceFade - _wParent.x * 3.8 * balanceFade,
        -_wParent.y * 1.4 * balanceFade,
        _axis.z * balanceStrength * balanceFade - _wParent.z * 3.8 * balanceFade,
      );
      if (_torque.lengthSq() > 65 * 65) _torque.setLength(65);
      torsoBody.applyTorqueImpulse(
        { x: _torque.x * clampedDt, y: _torque.y * clampedDt, z: _torque.z * clampedDt },
        true,
      );

      // Alternating reactive stumble steps directly into the fall velocity vector!
      const stepFreq = 7.4 + Math.min(8, speed) * 1.35;
      const stepWave = Math.sin(elapsed * stepFreq + this.stridePhase);
      const legStrideAmp = Math.min(1.0, 0.32 + speed * 0.11);
      const stride = stepWave * legStrideAmp;
      const kneeL = Math.max(0.14, -stepWave * 0.92 + 0.36);
      const kneeR = Math.max(0.14, stepWave * 0.92 + 0.36);

      if (speed > 0.65) {
        _stepFwd.set(linVel.x, 0, linVel.z).normalize();
        const swingLeft = stepWave > 0;
        const swingLeg = swingLeft ? this.parts.leftLeg : this.parts.rightLeg;
        const plantLeg = swingLeft ? this.parts.rightLeg : this.parts.leftLeg;
        // Swing leading leg out underneath falling center of mass
        _desiredDir.set(_stepFwd.x * 0.72, -1.0, _stepFwd.z * 0.72).normalize();
        aimLimbDir(swingLeg, 0, -1, 0, _desiredDir, 22 * balanceFade, 2.2, clampedDt, 46);
        _desiredDir.set(-_stepFwd.x * 0.32, -1.0, -_stepFwd.z * 0.32).normalize();
        aimLimbDir(plantLeg, 0, -1, 0, _desiredDir, 15 * balanceFade, 2.0, clampedDt, 40);
      } else {
        applyLimbPitchMuscle(this.parts.leftLeg, stride, 18 * balanceFade, 2.0, clampedDt);
        applyLimbPitchMuscle(this.parts.rightLeg, -stride, 18 * balanceFade, 2.0, clampedDt);
      }

      // Asymmetric knee buckle if struck in the leg!
      const buckleL = this.hitZone === 'leg' ? 0.42 : 0;
      setHingeMotor(this.kneeJointL, Math.min(1.85, kneeL + buckleL), 14 * balanceFade, 1.8);
      setHingeMotor(this.kneeJointR, kneeR, 14 * balanceFade, 1.8);
      applyLimbPitchMuscle(this.parts.leftShin, Math.min(1.85, kneeL + buckleL), 10 * balanceFade, 1.4, clampedDt, this.parts.leftLeg);
      applyLimbPitchMuscle(this.parts.rightShin, kneeR, 10 * balanceFade, 1.4, clampedDt, this.parts.rightLeg);
    } else {
      // Injured ground breathing & subtle asymmetric leg twitches
      const breath = Math.sin(elapsed * 3.1 + this.painPhase) * 0.14 * tone;
      const twitch = Math.sin(elapsed * 6.4 + this.stridePhase) * 0.11 * tone * Math.max(0, 1 - this.age * 0.25);
      applyLimbPitchMuscle(this.parts.leftLeg, -0.26 + breath + twitch, 5.5 * tone, 1.4, clampedDt);
      applyLimbPitchMuscle(this.parts.rightLeg, -0.14 - breath * 0.7, 5.5 * tone, 1.4, clampedDt);
      setHingeMotor(this.kneeJointL, 0.48 + twitch, 4.5 * tone, 1.2);
      setHingeMotor(this.kneeJointR, 0.34 - breath * 0.5, 4.5 * tone, 1.2);
      applyLimbPitchMuscle(this.parts.leftShin, 0.48 + twitch, 3.8 * tone, 1.1, clampedDt, this.parts.leftLeg);
      applyLimbPitchMuscle(this.parts.rightShin, 0.34 - breath * 0.5, 3.8 * tone, 1.1, clampedDt, this.parts.rightLeg);
    }

    // Phase B: Head Tracking / Whip-Back Recoil & Exact 3D Reach-for-Wound!
    if (this.hitZone === 'head') {
      // Brief whip-back recoil away from shot, then loose floppy head with weak hands-to-face reflex
      if (this.age < 0.2) {
        this.parts.head.body.applyImpulse(
          {
            x: this.impactDir.x * 1.4 * clampedDt * 60,
            y: 0.35 * clampedDt * 60,
            z: this.impactDir.z * 1.4 * clampedDt * 60,
          },
          true,
        );
      }
    } else if (tone > 0.2) {
      // Conscious self-preservation: keep eyes near horizon & tuck chin away from floor when falling
      if (isFalling && heightAboveGround < 1.35) {
        aimLimbDir(this.parts.head, 0, 1, 0, _upWorld, 16 * tone, 2.2, clampedDt, 34);
      } else {
        const headPitch = this.hitZone === 'torso' || this.hitZone === 'leg' ? 0.38 : -0.12;
        applyLimbPitchMuscle(this.parts.head, headPitch, 13 * tone, 2.0, clampedDt);
      }
    }

    // Exact 3D world-space arm reach helper toward a wound position on the body!
    const reachArmToPoint = (
      arm: RagdollPart,
      forearm: RagdollPart,
      elbow: RAPIER.RevoluteImpulseJoint,
      target: THREE.Vector3,
      strength: number,
      elbowBend: number,
    ) => {
      const at = arm.body.translation();
      _limbPos.set(at.x, at.y, at.z);
      _desiredDir.subVectors(target, _limbPos);
      aimLimbDir(arm, 0, -1, 0, _desiredDir, strength, 1.9, clampedDt, 46);
      setHingeMotor(elbow, elbowBend, strength * 0.72, 1.3);
      const ft = forearm.body.translation();
      _limbPos.set(ft.x, ft.y, ft.z);
      _desiredDir.subVectors(target, _limbPos);
      aimLimbDir(forearm, 0, -1, 0, _desiredDir, strength * 0.85, 1.5, clampedDt, 38);
    };

    if (this.hitZone === 'torso') {
      // Abdominal crunch + BOTH hands genuinely cross inward to clutch wounded stomach/chest!
      _woundPos.set(torsoPos.x, torsoPos.y - 0.04, torsoPos.z);
      reachArmToPoint(this.parts.leftArm, this.parts.leftForearm, this.elbowJointL, _woundPos, 24 * tone, -1.55);
      reachArmToPoint(this.parts.rightArm, this.parts.rightForearm, this.elbowJointR, _woundPos, 24 * tone, -1.55);
      if (this.age < 0.75) {
        torsoBody.applyTorqueImpulse(
          {
            x: _torsoRight.x * 16 * tone * clampedDt,
            y: 0,
            z: _torsoRight.z * 16 * tone * clampedDt,
          },
          true,
        );
      }
    } else if (this.hitZone === 'arm') {
      // Healthy left hand reaches across chest directly to clutch wounded right shoulder/arm!
      const rt = this.parts.rightArm.body.translation();
      _woundPos.set(rt.x, rt.y + 0.06, rt.z);
      reachArmToPoint(this.parts.leftArm, this.parts.leftForearm, this.elbowJointL, _woundPos, 26 * tone, -1.72);
      applyLimbPitchMuscle(this.parts.rightArm, -0.22, 4.5 * tone, 1.2, clampedDt);
      setHingeMotor(this.elbowJointR, -0.58, 4.2 * tone, 1.0);
    } else if (this.hitZone === 'leg') {
      // Both hands dive down toward wounded thigh while knees buckle!
      const lt = this.parts.leftLeg.body.translation();
      _woundPos.set(lt.x, lt.y + 0.04, lt.z);
      reachArmToPoint(this.parts.leftArm, this.parts.leftForearm, this.elbowJointL, _woundPos, 22 * tone, -0.82);
      reachArmToPoint(this.parts.rightArm, this.parts.rightForearm, this.elbowJointR, _woundPos, 18 * tone, -0.92);
      setHingeMotor(this.kneeJointL, 1.05, 11 * tone, 1.4);
      setHingeMotor(this.kneeJointR, 0.75, 9 * tone, 1.3);
    } else if (this.hitZone === 'head') {
      // Brief instinctive hands-to-face cover before going limp as tone drains
      const ht = this.parts.head.body.translation();
      _woundPos.set(ht.x, ht.y, ht.z);
      reachArmToPoint(this.parts.leftArm, this.parts.leftForearm, this.elbowJointL, _woundPos, 18 * tone, -1.8);
      reachArmToPoint(this.parts.rightArm, this.parts.rightForearm, this.elbowJointR, _woundPos, 18 * tone, -1.8);
    } else {
      // Blast: mid-air shock curl & flail
      const shock = Math.max(0, 1 - this.age * 1.1) * tone;
      applyLimbPitchMuscle(this.parts.leftArm, -1.15 * shock, 13 * shock, 1.3, clampedDt);
      applyLimbPitchMuscle(this.parts.rightArm, -1.15 * shock, 13 * shock, 1.3, clampedDt);
      setHingeMotor(this.elbowJointL, -0.9 * shock, 7 * shock, 1.0);
      setHingeMotor(this.elbowJointR, -0.9 * shock, 7 * shock, 1.0);
    }

    // Phase C: Ground-Aware Euphoria Fall Catch (arms extend toward ground ahead of momentum!)
    if (isFalling && this.age < 2.6 && tone > 0.25 && this.hitZone !== 'head') {
      const catchWeight = THREE.MathUtils.clamp((1.95 - heightAboveGround) / 1.4, 0.35, 1.0) * tone;
      _downTarget
        .set(
          THREE.MathUtils.clamp(linVel.x * 0.14, -0.85, 0.85),
          -1.0,
          THREE.MathUtils.clamp(linVel.z * 0.14, -0.85, 0.85),
        )
        .normalize();
      for (const [arm, forearm, elbow] of [
        [this.parts.leftArm, this.parts.leftForearm, this.elbowJointL],
        [this.parts.rightArm, this.parts.rightForearm, this.elbowJointR],
      ] as [RagdollPart, RagdollPart, RAPIER.RevoluteImpulseJoint][]) {
        aimLimbDir(arm, 0, -1, 0, _downTarget, 22 * catchWeight, 2.0, clampedDt, 46);
        setHingeMotor(elbow, -0.62, 9 * catchWeight, 1.2);
        aimLimbDir(forearm, 0, -1, 0, _downTarget, 14 * catchWeight, 1.5, clampedDt, 36);
      }
    }
  }

  public sync() {
    if (this.disposed) return;
    const sleeping = this.isSleeping();
    if (sleeping && this.syncedWhileSleeping) return;
    for (let i = 0; i < this.partList.length; i++) {
      const part = this.partList[i];
      const t = part.body.translation();
      const r = part.body.rotation();
      part.wrapper.position.set(t.x, t.y, t.z);
      part.wrapper.quaternion.set(r.x, r.y, r.z, r.w);
    }
    this.syncedWhileSleeping = sleeping;
  }

  public restore(): THREE.Vector3 {
    const finalPos = this.getTorsoPosition(new THREE.Vector3());
    if (this.disposed) return finalPos;
    this.disposed = true;

    for (const joint of this.joints) {
      try {
        this.world.removeImpulseJoint(joint, true);
      } catch {
        // Ignore if already removed
      }
    }
    this.joints.length = 0;

    // Restore proximal parents FIRST so child pivots re-attach cleanly
    const order: LimbName[] = [
      'torso',
      'leftArm',
      'rightArm',
      'leftLeg',
      'rightLeg',
      'head',
      'leftForearm',
      'rightForearm',
      'leftShin',
      'rightShin',
    ];
    for (const name of order) {
      const part = this.parts[name];
      part.origParent.add(part.pivot);
      part.pivot.position.copy(part.origPos);
      part.pivot.rotation.copy(part.origRot);
      this.scene.remove(part.wrapper);
      try {
        this.world.removeRigidBody(part.body);
      } catch {
        // Ignore if already cleaned up
      }
    }

    return finalPos;
  }
}
