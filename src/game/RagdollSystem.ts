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
  private stridePhase: number;
  private deadMotorsRelaxed = false;
  private syncedWhileSleeping = false;
  public disposed = false;

  constructor(
    world: RAPIER.World,
    scene: THREE.Scene,
    rig: HumanoidRig,
    baseVelocity: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 },
    hitZone: HitZone | 'blast' = 'torso',
  ) {
    this.world = world;
    this.scene = scene;
    this.hitZone = hitZone;
    this.stridePhase = Math.random() * Math.PI * 2;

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

  public setHitZone(zone: HitZone | 'blast') {
    this.hitZone = zone;
    this.age = 0;
    this.syncedWhileSleeping = false;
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
  public update(dt: number, alive: boolean, elapsed: number) {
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

    if (!alive) {
      // Relax all motors once on dead ragdolls (only joint limits remain active while moving!)
      if (!this.deadMotorsRelaxed) {
        setHingeMotor(this.elbowJointL, 0, 0, 0.25);
        setHingeMotor(this.elbowJointR, 0, 0, 0.25);
        setHingeMotor(this.kneeJointL, 0, 0, 0.30);
        setHingeMotor(this.kneeJointR, 0, 0, 0.30);
        this.deadMotorsRelaxed = true;
      }
      return;
    }
    this.deadMotorsRelaxed = false;

    const linVel = torsoBody.linvel();
    const speed = Math.hypot(linVel.x, linVel.z);
    _torsoUp.copy(_upWorld).applyQuaternion(_qParent);
    const uprightDot = _torsoUp.y; // 1 = standing upright, 0 = flat on ground
    const isFalling = linVel.y < -1.4 || (uprightDot < 0.72 && this.age < 1.3);

    // Phase A: Early balance & stumble reflex (first 0.85s after hit/shove)
    if (this.age < 0.85 && this.hitZone !== 'blast' && this.hitZone !== 'head') {
      const balanceFade = 1 - this.age / 0.85;
      _axis.crossVectors(_torsoUp, _upWorld);
      const balanceStrength = this.hitZone === 'leg' ? 14 : 26;
      torsoBody.applyTorqueImpulse(
        {
          x: _axis.x * balanceStrength * balanceFade * clampedDt,
          y: 0,
          z: _axis.z * balanceStrength * balanceFade * clampedDt,
        },
        true,
      );

      // Euphoria stumbling legs: drive ball-socket hips via PD torque & bend hinged knees backward!
      const stride = Math.sin(elapsed * 11 + this.stridePhase) * Math.min(0.9, 0.35 + speed * 0.08);
      const kneeL = Math.max(0.18, -stride * 0.95 + 0.35);
      const kneeR = Math.max(0.18, stride * 0.95 + 0.35);
      applyLimbPitchMuscle(this.parts.leftLeg, stride, 16 * balanceFade, 2.0, clampedDt);
      applyLimbPitchMuscle(this.parts.rightLeg, -stride, 16 * balanceFade, 2.0, clampedDt);
      setHingeMotor(this.kneeJointL, kneeL, 12 * balanceFade, 1.5);
      setHingeMotor(this.kneeJointR, kneeR, 12 * balanceFade, 1.5);
      applyLimbPitchMuscle(this.parts.leftShin, kneeL, 9 * balanceFade, 1.3, clampedDt, this.parts.leftLeg);
      applyLimbPitchMuscle(this.parts.rightShin, kneeR, 9 * balanceFade, 1.3, clampedDt, this.parts.rightLeg);
    } else {
      // Relaxed bend on ground with tiny breathing writhe
      const writhe = Math.sin(elapsed * 3.8 + this.stridePhase) * 0.16;
      applyLimbPitchMuscle(this.parts.leftLeg, -0.24 + writhe, 5.0, 1.4, clampedDt);
      applyLimbPitchMuscle(this.parts.rightLeg, -0.14 - writhe, 5.0, 1.4, clampedDt);
      setHingeMotor(this.kneeJointL, 0.42 + writhe * 0.8, 4.2, 1.2);
      setHingeMotor(this.kneeJointR, 0.32 - writhe * 0.8, 4.2, 1.2);
      applyLimbPitchMuscle(this.parts.leftShin, 0.42 + writhe * 0.8, 3.6, 1.1, clampedDt, this.parts.leftLeg);
      applyLimbPitchMuscle(this.parts.rightShin, 0.32 - writhe * 0.8, 3.6, 1.1, clampedDt, this.parts.rightLeg);
    }

    // Phase B: Hit-zone clutching & protective posture (shoulders + elbows + ball-socket shins!)
    const headStiff = this.hitZone === 'head' ? 0 : 12;
    const headPitch = this.hitZone === 'torso' || this.hitZone === 'leg' ? 0.38 : -0.15;
    applyLimbPitchMuscle(this.parts.head, headPitch, headStiff, 1.8, clampedDt);

    if (this.hitZone === 'torso') {
      // Curl arms inward over stomach/chest with bent elbows
      applyLimbPitchMuscle(this.parts.leftArm, -0.68, 15, 1.7, clampedDt);
      applyLimbPitchMuscle(this.parts.rightArm, -0.68, 15, 1.7, clampedDt);
      setHingeMotor(this.elbowJointL, -1.45, 10, 1.2);
      setHingeMotor(this.elbowJointR, -1.45, 10, 1.2);
      applyLimbPitchMuscle(this.parts.leftForearm, -1.45, 11, 1.3, clampedDt, this.parts.leftArm);
      applyLimbPitchMuscle(this.parts.rightForearm, -1.45, 11, 1.3, clampedDt, this.parts.rightArm);
    } else if (this.hitZone === 'arm') {
      // Left arm reaches across with tight bent elbow, right arm droops hurt
      applyLimbPitchMuscle(this.parts.leftArm, -0.95, 18, 1.8, clampedDt);
      applyLimbPitchMuscle(this.parts.rightArm, -0.25, 4, 1.2, clampedDt);
      setHingeMotor(this.elbowJointL, -1.75, 12, 1.3);
      setHingeMotor(this.elbowJointR, -0.55, 4, 1.0);
      applyLimbPitchMuscle(this.parts.leftForearm, -1.75, 12, 1.3, clampedDt, this.parts.leftArm);
      applyLimbPitchMuscle(this.parts.rightForearm, -0.55, 4, 0.9, clampedDt, this.parts.rightArm);
    } else if (this.hitZone === 'leg') {
      // Reach downward toward wounded leg & buckle hinged knees backward
      applyLimbPitchMuscle(this.parts.leftArm, -0.55, 14, 1.6, clampedDt);
      applyLimbPitchMuscle(this.parts.rightArm, -0.55, 14, 1.6, clampedDt);
      setHingeMotor(this.elbowJointL, -0.75, 8, 1.1);
      setHingeMotor(this.elbowJointR, -0.75, 8, 1.1);
      applyLimbPitchMuscle(this.parts.leftForearm, -0.75, 8, 1.0, clampedDt, this.parts.leftArm);
      applyLimbPitchMuscle(this.parts.rightForearm, -0.75, 8, 1.0, clampedDt, this.parts.rightArm);
      setHingeMotor(this.kneeJointL, 0.85, 9, 1.2);
      setHingeMotor(this.kneeJointR, 0.85, 9, 1.2);
      applyLimbPitchMuscle(this.parts.leftShin, 0.85, 8, 1.1, clampedDt, this.parts.leftLeg);
      applyLimbPitchMuscle(this.parts.rightShin, 0.85, 8, 1.1, clampedDt, this.parts.rightLeg);
    } else {
      // Shock fling outward/up on head/blast with bent elbows
      const shock = Math.max(0, 1 - this.age * 1.4);
      applyLimbPitchMuscle(this.parts.leftArm, -1.0 * shock, 10 * shock, 1.2, clampedDt);
      applyLimbPitchMuscle(this.parts.rightArm, -1.0 * shock, 10 * shock, 1.2, clampedDt);
      setHingeMotor(this.elbowJointL, -0.55, 4 * shock, 0.9);
      setHingeMotor(this.elbowJointR, -0.55, 4 * shock, 0.9);
    }

    // Phase C: Euphoria Falling Arm Brace (arms reach toward world ground with slightly bent elbows!)
    if (isFalling && this.age < 2.2) {
      _downTarget.set(0, -1, 0);
      for (const arm of [this.parts.leftArm, this.parts.rightArm]) {
        readQuat(arm.body.rotation(), _qChild);
        _limbDir.set(0, -1, 0).applyQuaternion(_qChild);
        _braceTorque.crossVectors(_limbDir, _downTarget);
        const braceStrength = 16;
        arm.body.applyTorqueImpulse(
          {
            x: _braceTorque.x * braceStrength * clampedDt,
            y: _braceTorque.y * braceStrength * clampedDt,
            z: _braceTorque.z * braceStrength * clampedDt,
          },
          true,
        );
      }
      applyLimbPitchMuscle(this.parts.leftForearm, -0.65, 8, 1.0, clampedDt, this.parts.leftArm);
      applyLimbPitchMuscle(this.parts.rightForearm, -0.65, 8, 1.0, clampedDt, this.parts.rightArm);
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
