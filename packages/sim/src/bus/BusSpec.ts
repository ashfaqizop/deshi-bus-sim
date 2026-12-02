// Data-only description of a bus. Units: metres, kilograms, seconds, newtons, N·m, rpm.
// Local frame: +x = right, +y = up, -z = forward. Origin = centre of mass at rest.
// Bangladesh drives on the LEFT, buses are right-hand drive, passenger doors on the LEFT side.

export interface AxleSpec {
  /** z of the axle relative to centre of mass (negative = in front). */
  z: number;
  /** Half the track width (distance from centre line to wheel centre). */
  halfTrack: number;
  radius: number;
  steer: boolean;
  drive: boolean;
  handbrake: boolean;
  /** Dual (twin) tyres on each side, typical for bus rear axles. */
  dual: boolean;
  /** Fraction of total brake torque on this axle. */
  brakeShare: number;
  antiRoll: number; // N/m
}

export interface BusSpec {
  id: string;
  nameBn: string;
  mass: number;
  /** Body dimensions (visual and collision box). */
  length: number;
  width: number;
  height: number;
  /** Height of the centre of mass above the ground at rest. */
  comHeight: number;
  /** Body bottom height above ground (ground clearance). */
  clearance: number;
  axles: AxleSpec[];
  suspension: {
    restLength: number;
    /** Static sag at the spec mass (m). Spring rates are derived from this. */
    staticSag: number;
    /** Damping ratio (0.2–0.4 is typical for leaf-spring buses). */
    dampingRatio: number;
    bumpStop: number; // maximum compression before the hard bump stop
  };
  engine: {
    idleRpm: number;
    redlineRpm: number;
    torqueCurve: ReadonlyArray<readonly [number, number]>;
    /** How fast free-revving rpm follows its target (1/s). */
    response: number;
    /** Engine braking torque = a + b·rpm (N·m) when off throttle. */
    brakeA: number;
    brakeB: number;
  };
  gearbox: {
    ratios: number[]; // forward gears, index 0 = 1st
    reverse: number;
    finalDrive: number;
    efficiency: number;
    shiftTime: number;
  };
  brakes: { maxTorque: number; handbrakeTorque: number };
  tyre: { mu: number; B: number; C: number; rollingResistance: number };
  steering: { maxAngle: number; rate: number; returnRate: number };
  aero: { cd: number; frontalArea: number };
}

const deg = Math.PI / 180;

/** Typical Dhaka "local" city bus: front engine, RWD, ~10.5 m, battered but proud. */
export const LOCAL_BUS: BusSpec = {
  id: 'local-city-bus',
  nameBn: 'লোকাল সিটি বাস',
  mass: 10500,
  length: 10.5,
  width: 2.45,
  height: 3.05,
  comHeight: 1.05,
  clearance: 0.4,
  axles: [
    { z: -3.15, halfTrack: 1.02, radius: 0.5, steer: true, drive: false, handbrake: false, dual: false, brakeShare: 0.45, antiRoll: 90000 },
    { z: 2.35, halfTrack: 0.92, radius: 0.5, steer: false, drive: true, handbrake: true, dual: true, brakeShare: 0.55, antiRoll: 140000 },
  ],
  suspension: { restLength: 0.36, staticSag: 0.12, dampingRatio: 0.32, bumpStop: 0.26 },
  engine: {
    idleRpm: 650,
    redlineRpm: 2600,
    torqueCurve: [
      [0, 0], [500, 300], [800, 520], [1100, 660], [1400, 700], [1800, 690], [2200, 610], [2600, 500], [2800, 0],
    ],
    response: 6,
    brakeA: 40,
    brakeB: 0.05,
  },
  gearbox: { ratios: [6.6, 3.9, 2.35, 1.45, 1.0], reverse: 6.2, finalDrive: 5.1, efficiency: 0.86, shiftTime: 0.45 },
  brakes: { maxTorque: 40000, handbrakeTorque: 30000 },
  tyre: { mu: 0.85, B: 7.5, C: 1.5, rollingResistance: 0.009 },
  steering: { maxAngle: 40 * deg, rate: 1.4, returnRate: 2.2 },
  aero: { cd: 0.75, frontalArea: 7.2 },
};
