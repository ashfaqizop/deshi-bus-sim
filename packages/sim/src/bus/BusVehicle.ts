import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { AxleSpec, BusSpec } from './BusSpec';
import { Drivetrain } from './Drivetrain';
import {
  type Q4, type V3, add, approach, clamp, cross, dot, lerp, norm, rotate, rotateAxis, scale, sub, v3,
} from '../math';

type R = typeof RAPIER_NS;

export type SteerDevice = 'keyboard' | 'gamepad' | 'wheel';

export interface BusControls {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1..1, + = right
  device: SteerDevice;
  handbrake: boolean;
}

export const NO_CONTROLS: BusControls = { throttle: 0, brake: 0, steer: 0, device: 'keyboard', handbrake: false };

export interface WheelState {
  axle: AxleSpec;
  axleIndex: number;
  side: -1 | 1;
  mount: V3; // local
  radius: number;
  springK: number;
  damperC: number;
  steerAngle: number;
  suspLength: number;
  compression: number;
  prevCompression: number;
  contact: boolean;
  point: V3;
  normal: V3;
  Fz: number;
  Fx: number;
  Fy: number;
  /** Fraction of available grip in use; > 1 means sliding. */
  slip: number;
  locked: boolean;
  spin: number; // visual rotation (rad)
  omega: number;
  /** Compression speed (m/s), used for bump sounds. */
  impact: number;
}

const UP: V3 = { x: 0, y: 1, z: 0 };
const FWD: V3 = { x: 0, y: 0, z: -1 };
const RIGHT: V3 = { x: 1, y: 0, z: 0 };

export function yawQuat(yaw: number): Q4 {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

/**
 * Raycast-wheel bus. One Rapier rigid body for the chassis; wheels, suspension, tyres,
 * drivetrain and brakes are simulated here and applied as impulses before each world.step().
 */
export class BusVehicle {
  readonly body: RAPIER_NS.RigidBody;
  readonly collider: RAPIER_NS.Collider;
  readonly drivetrain: Drivetrain;
  readonly wheels: WheelState[] = [];

  parkingBrake = true;
  steerInput = 0;
  steerAngle = 0;
  /** Effective pedal values after reverse logic (for lights/sounds/HUD). */
  appliedThrottle = 0;
  appliedBrake = 0;
  /** Smoothed acceleration in the bus frame (m/s², x right, y up, z back). */
  localAccel: V3 = v3();
  payload = 0;

  private readonly wheelbase: number;
  private prevVel: V3 = v3();
  private dirHold = 0;

  constructor(private R: R, private world: RAPIER_NS.World, readonly spec: BusSpec, position: V3, yaw = 0) {
    this.drivetrain = new Drivetrain(spec);

    const bodyDesc = R.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setRotation(yawQuat(yaw))
      .setCanSleep(false)
      .setLinearDamping(0.01)
      .setAngularDamping(0.08)
      .setAdditionalMassProperties(spec.mass, { x: 0, y: 0, z: 0 }, this.inertia(spec.mass), { x: 0, y: 0, z: 0, w: 1 });
    this.body = world.createRigidBody(bodyDesc);

    const boxH = spec.height - spec.clearance;
    const colDesc = R.ColliderDesc.cuboid(spec.width / 2, boxH / 2, spec.length / 2)
      .setTranslation(0, -spec.comHeight + spec.clearance + boxH / 2, 0)
      .setDensity(0)
      .setFriction(0.45)
      .setRestitution(0.05);
    this.collider = world.createCollider(colDesc, this.body);

    // Static axle loads from the axle positions (two-axle lever rule; extra axles share equally).
    const zs = spec.axles.map((a) => a.z);
    const loads =
      spec.axles.length === 2
        ? [zs[1] / (zs[1] - zs[0]), -zs[0] / (zs[1] - zs[0])]
        : spec.axles.map(() => 1 / spec.axles.length);
    this.wheelbase = Math.max(...zs) - Math.min(...zs);

    const g = 9.81;
    spec.axles.forEach((axle, ai) => {
      const wheelLoad = (spec.mass * g * loads[ai]) / 2;
      const k = wheelLoad / spec.suspension.staticSag;
      const c = 2 * spec.suspension.dampingRatio * Math.sqrt(k * (wheelLoad / g));
      for (const side of [-1, 1] as const) {
        const mountY = -spec.comHeight + axle.radius + (spec.suspension.restLength - spec.suspension.staticSag);
        this.wheels.push({
          axle, axleIndex: ai, side,
          mount: { x: side * axle.halfTrack, y: mountY, z: axle.z },
          radius: axle.radius, springK: k, damperC: c,
          steerAngle: 0, suspLength: spec.suspension.restLength - spec.suspension.staticSag,
          compression: spec.suspension.staticSag, prevCompression: spec.suspension.staticSag,
          contact: false, point: v3(), normal: { ...UP }, Fz: 0, Fx: 0, Fy: 0, slip: 0, locked: false,
          spin: 0, omega: 0, impact: 0,
        });
      }
    });
  }

  private inertia(m: number): V3 {
    const { width: w, height: h, length: l } = this.spec;
    // Solid box, slightly reduced: mass is concentrated low (chassis, engine, axles).
    return { x: (m / 12) * (h * h + l * l) * 0.9, y: (m / 12) * (w * w + l * l) * 0.9, z: (m / 12) * (w * w + h * h) * 0.8 };
  }

  get mass() { return this.spec.mass + this.payload; }

  /** Extra mass (passengers, luggage) in kg. Springs stay the same, so the bus sags realistically. */
  setPayload(kg: number) {
    this.payload = Math.max(0, kg);
    this.body.setAdditionalMassProperties(this.mass, { x: 0, y: 0, z: 0 }, this.inertia(this.mass), { x: 0, y: 0, z: 0, w: 1 }, true);
  }

  get position(): V3 { return this.body.translation(); }
  get rotation(): Q4 { return this.body.rotation(); }
  get velocity(): V3 { return this.body.linvel(); }
  get speed(): number { const v = this.body.linvel(); return Math.hypot(v.x, v.y, v.z); }
  get forwardSpeed(): number { return dot(this.body.linvel(), rotate(this.body.rotation(), FWD)); }

  reset(position: V3, yaw: number) {
    this.body.setTranslation(position, true);
    this.body.setRotation(yawQuat(yaw), true);
    this.body.setLinvel(v3(), true);
    this.body.setAngvel(v3(), true);
    this.prevVel = v3();
    for (const w of this.wheels) { w.omega = 0; w.prevCompression = w.compression; }
  }

  /** Advance the vehicle model by dt. Call right before world.step(). */
  step(dt: number, c: BusControls) {
    const spec = this.spec;
    const body = this.body;
    const t = body.translation();
    const q = body.rotation();
    const v = body.linvel();
    const w = body.angvel();
    const up = rotate(q, UP);
    const fwd = rotate(q, FWD);
    const right = rotate(q, RIGHT);
    const vFwd = dot(v, fwd);
    const gravity = this.world.gravity;

    // Local acceleration (for camera head-bob and passenger sway later).
    const acc = scale(sub(v, this.prevVel), 1 / dt);
    this.prevVel = { ...v };
    const accLocal = { x: dot(acc, right), y: dot(acc, up), z: -dot(acc, fwd) };
    const k = 1 - Math.exp(-dt * 8);
    this.localAccel = {
      x: lerp(this.localAccel.x, accLocal.x, k),
      y: lerp(this.localAccel.y, accLocal.y, k),
      z: lerp(this.localAccel.z, accLocal.z, k),
    };

    this.updateSteering(dt, c, Math.abs(vFwd));

    // --- Pedal logic: automatic gearbox reverses with the brake pedal when stopped. ---
    const dt_ = this.drivetrain;
    let throttle = c.throttle, brake = c.brake;
    if (dt_.mode === 'auto') {
      const slow = Math.abs(vFwd) < 0.6;
      if (dt_.displayGear < 0) {
        throttle = c.brake; brake = c.throttle;
        this.dirHold = slow && c.throttle > 0.3 && c.brake < 0.05 ? this.dirHold + dt : 0;
        if (this.dirHold > 0.3) { dt_.requestGear(1); this.dirHold = 0; }
      } else {
        this.dirHold = slow && c.brake > 0.3 && c.throttle < 0.05 ? this.dirHold + dt : 0;
        if (this.dirHold > 0.4) { dt_.requestGear(-1); this.dirHold = 0; }
        if (dt_.displayGear === 0 && c.throttle > 0.1) dt_.requestGear(1);
      }
    }
    const handbrake = c.handbrake || this.parkingBrake;
    this.appliedThrottle = throttle;
    this.appliedBrake = brake;

    // --- Suspension raycasts ---
    const sus = spec.suspension;
    let sumFz = 0;
    for (const wh of this.wheels) {
      const mountW = add(t, rotate(q, wh.mount));
      const maxDist = sus.restLength + wh.radius;
      const ray = new this.R.Ray(mountW, scale(up, -1));
      const hit = this.world.castRayAndGetNormal(ray, maxDist, true, undefined, undefined, undefined, body);
      wh.prevCompression = wh.compression;
      if (hit) {
        const toi = hit.timeOfImpact;
        wh.suspLength = Math.max(0, toi - wh.radius);
        wh.compression = clamp(sus.restLength - wh.suspLength, 0, sus.restLength);
        wh.contact = true;
        wh.point = add(mountW, scale(up, -toi));
        wh.normal = norm(hit.normal);
        if (dot(wh.normal, up) < 0) wh.normal = scale(wh.normal, -1);
      } else {
        wh.suspLength = sus.restLength;
        wh.compression = 0;
        wh.contact = false;
      }
      wh.impact = (wh.compression - wh.prevCompression) / dt;
      let Fs = 0;
      if (wh.contact) {
        Fs = wh.springK * wh.compression + wh.damperC * wh.impact * (wh.impact < 0 ? 1.3 : 1);
        if (wh.compression > sus.bumpStop) Fs += wh.springK * 10 * (wh.compression - sus.bumpStop);
      }
      wh.Fz = Fs;
    }
    // Anti-roll bars.
    for (let ai = 0; ai < spec.axles.length; ai++) {
      const l = this.wheels[ai * 2], r = this.wheels[ai * 2 + 1];
      if (!l.contact && !r.contact) continue;
      const f = spec.axles[ai].antiRoll * (l.compression - r.compression);
      if (l.contact) l.Fz += f;
      if (r.contact) r.Fz -= f;
    }
    for (const wh of this.wheels) {
      wh.Fz = clamp(wh.Fz, 0, this.mass * 9.81 * 2);
      sumFz += wh.Fz;
    }

    // --- Drivetrain ---
    const drivenWheels = this.wheels.filter((wh) => wh.axle.drive);
    const driveR = drivenWheels[0]?.radius ?? 0.5;
    const wheelTorque = dt_.update(dt, throttle, vFwd / driveR, vFwd);
    const torquePerWheel = drivenWheels.length ? wheelTorque / drivenWheels.length : 0;

    // --- Tyres ---
    const tyre = spec.tyre;
    for (const wh of this.wheels) {
      const axleWheels = 2;
      if (!wh.contact) {
        wh.Fx = wh.Fy = wh.slip = 0;
        wh.locked = false;
        wh.omega *= 1 - dt * 0.5;
        if (wh.axle.drive && dt_.clutch > 0) wh.omega = vFwd / wh.radius;
        wh.spin += wh.omega * dt;
        continue;
      }
      const n = wh.normal;
      let wf = wh.axle.steer ? rotateAxis(fwd, up, -wh.steerAngle) : fwd;
      wf = norm(sub(wf, scale(n, dot(wf, n))));
      const wr = cross(wf, n);
      const rel = sub(wh.point, t);
      const vp = add(v, cross(w, rel));
      const vx = dot(vp, wf), vy = dot(vp, wr);
      const mShare = sumFz > 0 ? (this.mass * wh.Fz) / sumFz : 0;
      const gAlong = dot(gravity, wf), gLat = dot(gravity, wr);
      const maxGrip = tyre.mu * wh.Fz;

      // Longitudinal: drive, brakes and rolling resistance (brakes can hold but never push backwards).
      const Fdrive = wh.axle.drive ? torquePerWheel / wh.radius : 0;
      let brakeT = (brake * spec.brakes.maxTorque * wh.axle.brakeShare) / axleWheels;
      if (handbrake && wh.axle.handbrake) brakeT += spec.brakes.handbrakeTorque / axleWheels;
      const resist = brakeT / wh.radius + tyre.rollingResistance * wh.Fz;
      const Fneed = -mShare * (vx / dt + gAlong);
      let Fx = Fdrive + clamp(Fneed - Fdrive, -resist, resist);
      wh.locked = brakeT / wh.radius > maxGrip * 1.05 && Math.abs(vx) > 0.8;

      // Lateral: Pacejka-style curve at speed, static grip near standstill.
      const B = tyre.B * (wh.axle.dual ? 1.25 : 1);
      const alpha = Math.atan2(vy, Math.max(Math.abs(vx), 0.5));
      const FyCurve = -Math.sign(alpha) * maxGrip * Math.sin(tyre.C * Math.atan(B * Math.abs(alpha)));
      const FyStatic = clamp(-0.7 * mShare * (vy / dt + gLat), -maxGrip, maxGrip);
      let Fy = lerp(FyStatic, FyCurve, clamp(Math.abs(vx) / 4, 0, 1));
      if (wh.locked) Fy *= 0.35;

      // Friction circle.
      const F = Math.hypot(Fx, Fy);
      wh.slip = maxGrip > 0 ? F / maxGrip : 0;
      if (F > maxGrip && F > 0) { const s = maxGrip / F; Fx *= s; Fy *= s; }
      if (wh.locked) wh.slip = Math.max(wh.slip, 1.2);
      wh.Fx = Fx; wh.Fy = Fy;

      const force = add(add(scale(n, wh.Fz), scale(wf, Fx)), scale(wr, Fy));
      body.applyImpulseAtPoint(scale(force, dt), wh.point, true);

      wh.omega = wh.locked ? 0 : vx / wh.radius;
      wh.spin += wh.omega * dt;
    }

    // --- Aerodynamic drag ---
    const sp = Math.hypot(v.x, v.y, v.z);
    if (sp > 0.1) {
      const drag = 0.5 * 1.2 * spec.aero.cd * spec.aero.frontalArea * sp;
      body.applyImpulse(scale(v, -drag * dt), true);
    }
  }

  private updateSteering(dt: number, c: BusControls, speed: number) {
    const st = this.spec.steering;
    const highSpeed = clamp((speed - 4) / 22, 0, 1);
    if (c.device === 'wheel') {
      this.steerInput = clamp(c.steer, -1, 1);
    } else if (c.device === 'gamepad') {
      this.steerInput = approach(this.steerInput, clamp(c.steer, -1, 1) * lerp(1, 0.5, highSpeed), st.rate * 2.2 * dt);
    } else {
      const target = clamp(c.steer, -1, 1) * lerp(1, 0.35, highSpeed);
      const returning = target === 0 || Math.sign(target) !== Math.sign(this.steerInput);
      this.steerInput = approach(this.steerInput, target, (returning ? st.returnRate : st.rate) * dt);
    }
    this.steerAngle = this.steerInput * st.maxAngle;

    // Ackermann geometry: inner wheel turns more.
    const d = this.steerAngle;
    for (const wh of this.wheels) {
      if (!wh.axle.steer) { wh.steerAngle = 0; continue; }
      if (Math.abs(d) < 1e-4) { wh.steerAngle = 0; continue; }
      const turnR = this.wheelbase / Math.tan(Math.abs(d));
      const inner = Math.sign(d) === wh.side;
      wh.steerAngle = Math.sign(d) * Math.atan(this.wheelbase / (turnR + (inner ? -1 : 1) * wh.axle.halfTrack));
    }
  }
}
