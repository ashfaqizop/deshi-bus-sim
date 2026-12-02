import type { BusSpec } from './BusSpec';
import { approach, clamp, curve, lerp } from '../math';

export type GearMode = 'auto' | 'manual';
const RPM_PER_RADS = 60 / (2 * Math.PI);

/**
 * Diesel engine + clutch + gearbox + final drive.
 * The clutch is automated in both modes (no stalling) — "manual" means the player picks gears.
 */
export class Drivetrain {
  gear = 1; // -1 = reverse, 0 = neutral, 1..n forward
  mode: GearMode = 'auto';
  rpm: number;
  engineOn = true;
  /** 0..1, how engaged the clutch is (for HUD/audio). */
  clutch = 0;
  /** Engine output torque this step (N·m, for audio "load"). */
  load = 0;
  limiter = false;

  private shiftTimer = 0;
  private pendingGear = 1;
  private sinceShift = 10;
  private starter = 0;
  private locked = false;

  constructor(private spec: BusSpec) {
    this.rpm = spec.engine.idleRpm;
  }

  get gearCount() { return this.spec.gearbox.ratios.length; }
  get shifting() { return this.shiftTimer > 0; }
  get starting() { return this.starter > 0; }
  /** Gear the box is in or going to. */
  get displayGear() { return this.shiftTimer > 0 ? this.pendingGear : this.gear; }

  ratio(g = this.gear): number {
    const gb = this.spec.gearbox;
    if (g > 0) return gb.ratios[g - 1] * gb.finalDrive;
    if (g < 0) return -gb.reverse * gb.finalDrive;
    return 0;
  }

  torqueAt(rpm: number) { return curve(this.spec.engine.torqueCurve, rpm); }

  requestGear(g: number) {
    g = clamp(g, -1, this.gearCount);
    if (g === this.displayGear) return;
    this.pendingGear = g;
    this.shiftTimer = this.spec.gearbox.shiftTime;
    this.sinceShift = 0;
  }
  shiftUp() { this.requestGear(this.displayGear + 1); }
  shiftDown() { this.requestGear(this.displayGear - 1); }

  toggleEngine() {
    if (this.engineOn || this.starter > 0) { this.engineOn = false; this.starter = 0; }
    else this.starter = 0.9;
  }

  /**
   * @param throttle 0..1
   * @param wheelOmega mean driven-wheel angular speed (rad/s, + = forward)
   * @param forwardSpeed vehicle speed along its heading (m/s)
   * @returns total torque at the driven wheels (N·m, + pushes forward)
   */
  update(dt: number, throttle: number, wheelOmega: number, forwardSpeed: number): number {
    const e = this.spec.engine;
    this.sinceShift += dt;
    this.limiter = false;

    // Starter motor / engine off.
    if (this.starter > 0) {
      this.starter -= dt;
      this.rpm = approach(this.rpm, 280, 900 * dt);
      if (this.starter <= 0) { this.engineOn = true; this.rpm = e.idleRpm * 1.25; }
    }
    if (!this.engineOn) {
      if (this.starter <= 0) this.rpm = approach(this.rpm, 0, 900 * dt);
      this.clutch = 0;
      this.load = 0;
      return 0;
    }

    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      if (this.shiftTimer <= 0) { this.gear = this.pendingGear; this.locked = true; }
    }

    if (this.mode === 'auto') this.autoShift(throttle, forwardSpeed);

    const ratio = this.shiftTimer > 0 ? 0 : this.ratio();
    let engineTorque = 0;

    if (ratio === 0) {
      // Neutral or mid-shift: engine spins freely.
      this.clutch = 0;
      const target = e.idleRpm + throttle * (e.redlineRpm + 150 - e.idleRpm);
      this.rpm = approach(this.rpm, target, (this.rpm < target ? 2600 : 1400) * dt);
      this.load = throttle * this.torqueAt(this.rpm);
      if (this.rpm >= e.redlineRpm) this.limiter = true;
      return 0;
    }

    const coupledRpm = wheelOmega * ratio * RPM_PER_RADS; // positive when moving in gear's direction
    if (this.locked && coupledRpm < e.idleRpm) this.locked = false;
    // Lock up once the wheels catch the engine (smooth pull-away, no rpm jump).
    if (!this.locked && coupledRpm >= Math.max(e.idleRpm, this.rpm - 40)) this.locked = true;
    if (this.locked) {
      // Clutch fully engaged: engine locked to wheels.
      this.clutch = 1;
      this.rpm = coupledRpm;
      const drive = this.rpm < e.redlineRpm ? this.torqueAt(this.rpm) * throttle : 0;
      if (this.rpm >= e.redlineRpm) this.limiter = true;
      const brake = (e.brakeA + e.brakeB * this.rpm) * (1 - throttle);
      engineTorque = drive - brake;
    } else {
      // Clutch slipping (pulling away). Engine held near a launch rpm by the throttle.
      const target = e.idleRpm + throttle * (1350 - e.idleRpm);
      this.rpm = approach(this.rpm, Math.max(target, coupledRpm), 1800 * dt);
      this.clutch = clamp(throttle * 3, 0, 1) * lerp(0.6, 1, clamp(coupledRpm / e.idleRpm, 0, 1));
      engineTorque = this.torqueAt(this.rpm) * throttle * this.clutch;
    }
    this.load = Math.max(0, engineTorque);
    return engineTorque * ratio * this.spec.gearbox.efficiency;
  }

  private autoShift(throttle: number, v: number) {
    if (this.shiftTimer > 0 || this.gear <= 0 || this.sinceShift < 1.0) return;
    const e = this.spec.engine;
    const up = lerp(1450, 2350, throttle);
    const down = lerp(760, 1150, throttle);
    if (this.rpm > up && this.gear < this.gearCount && v > 0.5) this.requestGear(this.gear + 1);
    else if (this.rpm < down && this.gear > 1) {
      // Pick the highest gear that lands above the downshift point.
      let g = this.gear - 1;
      const omega = this.rpm / (this.ratio() * RPM_PER_RADS);
      while (g > 1 && omega * this.ratio(g) * RPM_PER_RADS < down * 1.15) g--;
      this.requestGear(g);
    } else if (throttle > 0.92 && this.gear > 1 && this.rpm < 1250) {
      const nextRpm = (this.rpm * this.ratio(this.gear - 1)) / this.ratio();
      if (nextRpm < e.redlineRpm * 0.85) this.requestGear(this.gear - 1); // kick-down
    }
  }
}
