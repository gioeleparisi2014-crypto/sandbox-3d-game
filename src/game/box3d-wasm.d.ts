declare module 'box3d-wasm/standard' {
  export interface B3Vec3 {
    x: number;
    y: number;
    z: number;
  }

  export interface B3Quat {
    x: number;
    y: number;
    z: number;
    w: number;
  }

  export interface B3ShapeOptions {
    halfExtents?: B3Vec3;
    radius?: number;
    height?: number;
    density?: number;
    friction?: number;
    restitution?: number;
    isSensor?: boolean;
    enableContactEvents?: boolean;
    enableHitEvents?: boolean;
    userData?: number;
  }

  export interface B3BodyOptions {
    type: 'static' | 'kinematic' | 'dynamic';
    position?: B3Vec3;
    rotation?: B3Quat;
    linearVelocity?: B3Vec3;
    angularVelocity?: B3Vec3;
    linearDamping?: number;
    angularDamping?: number;
    userData?: number;
  }

  export interface B3Shape {
    userData?: number;
    destroy(): void;
    delete?(): void;
  }

  export interface B3Body {
    userData?: number;
    createBox(options: B3ShapeOptions): B3Shape;
    createSphere(options: B3ShapeOptions): B3Shape;
    getPosition(): B3Vec3;
    getRotation(): B3Quat;
    getLinearVelocity(): B3Vec3;
    setLinearVelocity(v: B3Vec3): void;
    setAngularVelocity(v: B3Vec3): void;
    setAwake(awake: boolean): void;
    isAwake(): boolean;
    destroy(): void;
    delete?(): void;
  }

  export interface B3ContactHitEvent {
    shapeUserDataA: number;
    shapeUserDataB: number;
    point: B3Vec3;
    normal: B3Vec3;
    approachSpeed: number;
  }

  export interface B3ContactEvents {
    begin: Array<{ shapeUserDataA: number; shapeUserDataB: number }>;
    end: Array<{ shapeUserDataA: number; shapeUserDataB: number }>;
    hit: B3ContactHitEvent[];
  }

  export interface B3RayCastResult {
    hit: boolean;
    point: B3Vec3;
    normal: B3Vec3;
    fraction: number;
    shapeUserData: number;
    bodyUserData: number;
  }

  export interface B3World {
    createBody(options: B3BodyOptions): B3Body;
    step(timeStep: number, subStepCount: number): void;
    getContactEvents(): B3ContactEvents;
    castRayClosest(origin: B3Vec3, translation: B3Vec3): B3RayCastResult;
    destroy(): void;
    delete?(): void;
  }

  export interface Box3DModule {
    World: new (options: {
      gravity: B3Vec3;
      enableSleep?: boolean;
      enableContinuous?: boolean;
    }) => B3World;
    threaded?: boolean;
  }

  export default function Box3D(options?: {
    locateFile?: (path: string) => string;
  }): Promise<Box3DModule>;
}
