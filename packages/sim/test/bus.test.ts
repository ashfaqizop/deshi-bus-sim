import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { BusVehicle, LOCAL_BUS, type BusControls } from '../src';

const DT = 1 / 120;
const kmh = (ms: number) => ms * 3.6;

beforeAll(async () => { await RAPIER.init(); });

function makeWorld(slopeDeg = 0) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const a = (slopeDeg * Math.PI) / 180;
  // Ground plane tilted around x: positive slope rises toward -z (bus forward).
  const ground = RAPIER.ColliderDesc.cuboid(3000, 1, 3000)
    .setTranslation(0, -1, 0)
    .setRotation({ x: Math.sin(a / 2), y: 0, z: 0, w: Math.cos(a / 2) })
    .setFriction(1);
  world.createCollider(ground);
  return world;
}

function run(world: RAPIER.World, bus: BusVehicle, seconds: number, c: Partial<BusControls>, each?: (t: number) => void) {
  const ctl: BusControls = { throttle: 0, brake: 0, steer: 0, device: 'keyboard', handbrake: false, ...c };
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    bus.step(DT, ctl);
    world.step();
    each?.(i * DT);
  }
}

describe('local bus physics', () => {
  it('settles on its suspension without bouncing away', () => {
    const world = makeWorld();
    const bus = new BusVehicle(RAPIER, world, LOCAL_BUS, { x: 0, y: 1.3, z: 0 });
    run(world, bus, 4, {});
    const p = bus.position;
    expect(p.y).toBeGreaterThan(LOCAL_BUS.comHeight - 0.08);
    expect(p.y).toBeLessThan(LOCAL_BUS.comHeight + 0.08);
    expect(bus.speed).toBeLessThan(0.05);
    for (const w of bus.wheels) expect(w.contact).toBe(true);
  });

  it('accelerates like a loaded diesel bus and shifts gears', () => {
    const world = makeWorld();
    const bus = new BusVehicle(RAPIER, world, LOCAL_BUS, { x: 0, y: 1.1, z: 0 });
    bus.parkingBrake = false;
    run(world, bus, 1, {});
    let t50 = -1;
    let maxGear = 1;
    run(world, bus, 40, { throttle: 1 }, (t) => {
      if (t50 < 0 && kmh(bus.forwardSpeed) >= 50) t50 = t;
      maxGear = Math.max(maxGear, bus.drivetrain.gear);
    });
    console.log(`0-50 km/h: ${t50.toFixed(1)} s, speed after 40 s: ${kmh(bus.forwardSpeed).toFixed(1)} km/h, gear ${bus.drivetrain.gear}`);
    expect(t50).toBeGreaterThan(8);
    expect(t50).toBeLessThan(30);
    expect(maxGear).toBeGreaterThanOrEqual(4);
    expect(kmh(bus.forwardSpeed)).toBeLessThan(100);
    expect(Math.abs(bus.position.x)).toBeLessThan(1); // drives straight
  });

  it('brakes from 50 km/h to standstill in a realistic distance', () => {
    const world = makeWorld();
    const bus = new BusVehicle(RAPIER, world, LOCAL_BUS, { x: 0, y: 1.1, z: 0 });
    bus.parkingBrake = false;
    run(world, bus, 1, {});
    bus.body.setLinvel({ x: 0, y: 0, z: -50 / 3.6 }, true);
    const z0 = bus.position.z;
    let dist = -1;
    run(world, bus, 8, { brake: 1 }, () => {
      if (dist < 0 && bus.speed < 0.1) dist = Math.abs(bus.position.z - z0);
    });
    console.log(`braking distance from 50 km/h: ${dist.toFixed(1)} m`);
    expect(dist).toBeGreaterThan(10);
    expect(dist).toBeLessThan(25);
  });

  it('turns at full lock without rolling over', () => {
    const world = makeWorld();
    const bus = new BusVehicle(RAPIER, world, LOCAL_BUS, { x: 0, y: 1.1, z: 0 });
    bus.parkingBrake = false;
    run(world, bus, 1, {});
    bus.body.setLinvel({ x: 0, y: 0, z: -35 / 3.6 }, true);
    let minUp = 1;
    run(world, bus, 10, { throttle: 0.4, steer: 1 }, () => {
      const q = bus.rotation;
      const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
      minUp = Math.min(minUp, upY);
    });
    console.log(`min up.y while turning: ${minUp.toFixed(3)}, heading changed, pos ${JSON.stringify(bus.position)}`);
    expect(minUp).toBeGreaterThan(0.9);
    expect(bus.position.x).toBeGreaterThan(2); // turned right
  });

  it('parking brake holds the bus on a 12% hill', () => {
    const world = makeWorld(Math.atan(0.12) * 180 / Math.PI);
    const bus = new BusVehicle(RAPIER, world, LOCAL_BUS, { x: 0, y: 1.3, z: 0 });
    run(world, bus, 2, {});
    const p0 = bus.position;
    run(world, bus, 5, {});
    const drift = Math.hypot(bus.position.x - p0.x, bus.position.z - p0.z);
    console.log(`drift on hill: ${(drift * 100).toFixed(1)} cm`);
    expect(drift).toBeLessThan(0.05);
  });

  it('pulls away up a 12% hill', () => {
    const world = makeWorld(Math.atan(0.12) * 180 / Math.PI);
    const bus = new BusVehicle(RAPIER, world, LOCAL_BUS, { x: 0, y: 1.3, z: 0 });
    run(world, bus, 2, {});
    bus.parkingBrake = false;
    run(world, bus, 10, { throttle: 1 });
    console.log(`hill climb speed after 10 s: ${kmh(bus.forwardSpeed).toFixed(1)} km/h`);
    expect(bus.forwardSpeed).toBeGreaterThan(2);
  });

  it('reverses with the brake pedal in automatic mode', () => {
    const world = makeWorld();
    const bus = new BusVehicle(RAPIER, world, LOCAL_BUS, { x: 0, y: 1.1, z: 0 });
    bus.parkingBrake = false;
    run(world, bus, 1, {});
    run(world, bus, 5, { brake: 1 });
    expect(bus.drivetrain.gear).toBe(-1);
    expect(bus.forwardSpeed).toBeLessThan(-1);
  });
});
