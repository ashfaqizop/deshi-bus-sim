import * as THREE from 'three';
import type { BusVehicle, WheelState } from '@deshi/sim';
import { DEFAULT_TEXT, SCHEMES, paintDestination, paintFront, paintRear, paintSide, rng, type LiveryText } from './Livery';

// Body frame used for modelling: y = 0 is the ground at rest, z = 0 is the bus centre, -z = forward.
const Y = {
  bottom: 0.4,
  floor: 0.95,
  winBottom: 1.5,
  winTop: 2.42,
  roof: 2.95,
  frontPanelTop: 1.15,
  windshieldTop: 2.5,
};
const WALL = 0.05;
const DOOR = { z0: -4.62, z1: -3.6 };

export const DRIVER_EYE = new THREE.Vector3(0.6, 2.12, -4.35); // body frame, right-hand drive

function mat(color: THREE.ColorRepresentation, opts: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, ...opts });
}

function box(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/** Box spanning explicit ranges. */
function span(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, m: THREE.Material, parent: THREE.Object3D) {
  return box(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0), m, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, parent);
}

interface WheelVisual { state: WheelState; pos: THREE.Group; steer: THREE.Group; spin: THREE.Group }

export class BusModel {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  private wheels: WheelVisual[] = [];
  private steeringWheel!: THREE.Group;
  private brakeMat!: THREE.MeshStandardMaterial;
  private reverseMat!: THREE.MeshStandardMaterial;
  private headMat!: THREE.MeshStandardMaterial;

  constructor(private vehicle: BusVehicle, seed = 1, text: LiveryText = DEFAULT_TEXT) {
    const spec = vehicle.spec;
    this.body.position.y = -spec.comHeight;
    this.root.add(this.body);
    const scheme = SCHEMES[seed % SCHEMES.length];
    const L = spec.length, W = spec.width;
    const zF = -L / 2, zR = L / 2;
    const xo = W / 2;

    const interior = mat('#d9d2bd', { side: THREE.DoubleSide });
    const darkTrim = mat('#1c1c1c', { roughness: 0.6 });
    const chrome = mat('#cfd3d6', { metalness: 0.9, roughness: 0.25 });
    const glass = new THREE.MeshStandardMaterial({
      color: '#1b2a33', transparent: true, opacity: 0.28, roughness: 0.05, metalness: 0.3, side: THREE.DoubleSide, depthWrite: false,
    });

    // --- Shell (thin walls so the cockpit camera sees out of the windows) ---
    const arches = spec.axles.map((a) => ({ z: a.z, r: a.dual ? 0.68 : 0.62, y: 0.5 }));
    for (const side of [-1, 1]) {
      const x0 = side * (xo - WALL), x1 = side * xo;
      // Lower panel split around arches (and the door on the left).
      const cuts: [number, number, number][] = arches.map((a) => [a.z - a.r, a.z + a.r, 1.12]);
      if (side < 0) cuts.push([DOOR.z0, DOOR.z1, Y.winTop]);
      cuts.sort((a, b) => a[0] - b[0]);
      let z = zF;
      for (const [c0, c1, top] of cuts) {
        if (c0 > z) span(x0, x1, Y.bottom, Y.winBottom, z, c0, interior, this.body);
        if (top < Y.winBottom) span(x0, x1, top, Y.winBottom, c0, c1, interior, this.body);
        z = c1;
      }
      span(x0, x1, Y.bottom, Y.winBottom, z, zR, interior, this.body);
      // Upper band + pillars.
      span(x0, x1, Y.winTop, Y.roof, zF, zR, interior, this.body);
      for (let pz = zF + 0.06; pz <= zR; pz += 1.18) {
        if (side < 0 && pz > DOOR.z0 - 0.05 && pz < DOOR.z1 + 0.05) continue;
        span(x0 * 1.002, x1 * 1.002, Y.winBottom, Y.winTop, pz - 0.06, pz + 0.06, darkTrim, this.body);
      }
      // Side glass (skip the door).
      const glassSegs = side < 0 ? [[zF + 1.2, DOOR.z0], [DOOR.z1, zR]] : [[zF + 0.15, zR]];
      for (const [g0, g1] of glassSegs) {
        const g = new THREE.Mesh(new THREE.PlaneGeometry(g1 - g0, Y.winTop - Y.winBottom), glass);
        g.position.set(side * (xo - WALL * 0.5), (Y.winTop + Y.winBottom) / 2, (g0 + g1) / 2);
        g.rotation.y = Math.PI / 2;
        this.body.add(g);
      }
      // Livery plane.
      const lay = { length: L, yBottom: Y.bottom, yTop: Y.roof, winBottom: Y.winBottom, winTop: Y.winTop, arches, door: { ...DOOR, yTop: Y.winTop } };
      const tex = paintSide(side < 0 ? 'left' : 'right', lay, scheme, text, seed);
      const liv = new THREE.Mesh(
        new THREE.PlaneGeometry(L, Y.roof - Y.bottom),
        new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.5, roughness: 0.55, metalness: 0.1 }),
      );
      liv.position.set(side * (xo + 0.004), (Y.roof + Y.bottom) / 2, 0);
      liv.rotation.y = side * Math.PI / 2;
      liv.castShadow = true;
      this.body.add(liv);
    }

    // Floor, roof, ceiling.
    span(-xo, xo, Y.floor - 0.06, Y.floor, zF, zR, mat('#3a3a38', { roughness: 0.95 }), this.body);
    span(-xo + 0.02, xo - 0.02, Y.bottom, Y.floor - 0.06, zF + 0.3, zR - 0.3, darkTrim, this.body); // chassis under floor
    const roof = span(-xo - 0.01, xo + 0.01, Y.roof, Y.roof + 0.08, zF, zR, mat('#efe9da', { roughness: 0.6 }), this.body);
    roof.castShadow = true;
    for (const vz of [-2.2, 1.4]) span(-0.45, 0.45, Y.roof + 0.08, Y.roof + 0.18, vz - 0.4, vz + 0.4, mat('#d0c8b5'), this.body);
    for (const s of [-1, 1]) span(s * (xo - 0.12), s * (xo - 0.08), Y.roof + 0.08, Y.roof + 0.13, zF + 0.6, zR - 0.4, chrome, this.body);

    // Front: lower panel with painted grille, windshield, destination board.
    const front = new THREE.Mesh(new THREE.PlaneGeometry(W, Y.frontPanelTop - Y.bottom), new THREE.MeshStandardMaterial({ map: paintFront(scheme, text, seed), roughness: 0.55 }));
    front.position.set(0, (Y.frontPanelTop + Y.bottom) / 2, zF - 0.004);
    front.rotation.y = Math.PI;
    this.body.add(front);
    span(-xo, xo, Y.bottom, Y.frontPanelTop, zF, zF + WALL, interior, this.body);
    const ws = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.1, Y.windshieldTop - Y.frontPanelTop), glass);
    ws.position.set(0, (Y.windshieldTop + Y.frontPanelTop) / 2, zF + 0.02);
    this.body.add(ws);
    span(-0.04, 0.04, Y.frontPanelTop, Y.windshieldTop, zF, zF + 0.06, darkTrim, this.body); // centre divider
    span(-xo, xo, Y.windshieldTop, Y.roof + 0.08, zF, zF + WALL, darkTrim, this.body);
    const dest = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.78, 0.34), new THREE.MeshBasicMaterial({ map: paintDestination(text) }));
    dest.position.set(0, (Y.windshieldTop + Y.roof + 0.08) / 2, zF - 0.006);
    dest.rotation.y = Math.PI;
    this.body.add(dest);

    // Rear.
    const rearH = Y.roof - Y.bottom;
    const winTopFrac = (Y.roof - 2.42) / rearH, winBotFrac = (Y.roof - 1.8) / rearH;
    const rear = new THREE.Mesh(
      new THREE.PlaneGeometry(W, rearH),
      new THREE.MeshStandardMaterial({ map: paintRear(scheme, text, seed, { top: winTopFrac, bottom: winBotFrac }), transparent: true, alphaTest: 0.5, roughness: 0.55 }),
    );
    rear.position.set(0, (Y.roof + Y.bottom) / 2, zR + 0.004);
    this.body.add(rear);
    span(-xo, xo, Y.bottom, 1.8, zR - WALL, zR, interior, this.body);
    span(-xo, xo, 2.42, Y.roof, zR - WALL, zR, interior, this.body);
    for (const s of [-1, 1]) span(s * xo, s * (xo * 0.76), 1.8, 2.42, zR - WALL, zR, interior, this.body);
    const rg = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.76, 0.62), glass);
    rg.position.set(0, 2.11, zR - 0.02);
    this.body.add(rg);

    // Bumpers, mudguards, exhaust.
    span(-xo - 0.04, xo + 0.04, 0.38, 0.62, zF - 0.14, zF, darkTrim, this.body);
    span(-xo - 0.04, xo + 0.04, 0.38, 0.6, zR, zR + 0.12, darkTrim, this.body);
    for (const a of spec.axles) for (const s of [-1, 1]) span(s * (xo - 0.05), s * (xo - 0.45), 0.2, 0.6, a.z + (a.dual ? 0.72 : 0.66), a.z + (a.dual ? 0.76 : 0.7), mat('#111'), this.body);
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.5, 10), chrome);
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(-0.8, 0.35, zR - 0.05);
    this.body.add(exhaust);

    // Lights.
    this.headMat = new THREE.MeshStandardMaterial({ color: '#fffbe8', emissive: '#fff4c4', emissiveIntensity: 0.4 });
    for (const s of [-1, 1]) {
      for (const dx of [0.72, 0.98]) {
        const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.05, 16), this.headMat);
        hl.rotation.x = Math.PI / 2;
        hl.position.set(s * dx, 0.78, zF - 0.02);
        this.body.add(hl);
      }
      const ind = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.04), mat('#ffa31a', { emissive: '#ff8c00', emissiveIntensity: 0.15 }));
      ind.position.set(s * 1.0, 0.98, zF - 0.02);
      this.body.add(ind);
    }
    this.brakeMat = new THREE.MeshStandardMaterial({ color: '#7a0a0a', emissive: '#ff1a1a', emissiveIntensity: 0.15 });
    this.reverseMat = new THREE.MeshStandardMaterial({ color: '#dddddd', emissive: '#ffffff', emissiveIntensity: 0 });
    for (const s of [-1, 1]) {
      span(s * (xo - 0.06), s * (xo - 0.26), 0.7, 1.25, zR + 0.005, zR + 0.03, this.brakeMat, this.body);
      span(s * (xo - 0.06), s * (xo - 0.26), 0.62, 0.69, zR + 0.005, zR + 0.03, this.reverseMat, this.body);
    }

    // "Rabbit ear" mirrors.
    for (const s of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.75, 6), darkTrim);
      arm.position.set(s * (xo + 0.12), 2.45, zF - 0.28);
      arm.rotation.x = -0.9;
      arm.rotation.z = s * 0.35;
      this.body.add(arm);
      const mirror = box(0.08, 0.42, 0.24, darkTrim, s * (xo + 0.22), 2.05, zF - 0.55, this.body);
      mirror.rotation.y = s * 0.35;
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.38), chrome);
      face.position.set(s * (xo + 0.22), 2.05, zF - 0.42);
      face.rotation.y = s * 0.35;
      this.body.add(face);
    }

    this.buildInterior(scheme.base, chrome, darkTrim, seed);
    this.buildWheels(chrome);
  }

  private buildInterior(accent: string, chrome: THREE.Material, darkTrim: THREE.Material, seed: number) {
    const b = this.body;
    const spec = this.vehicle.spec;
    const xo = spec.width / 2;
    const zF = -spec.length / 2;
    const seatMat = mat(accent, { roughness: 0.5 });
    const seatFrame = mat('#888', { metalness: 0.6, roughness: 0.4 });
    // Passenger seats: 2 + 2 with an aisle. Left side starts behind the door.
    for (let z = -2.9; z < spec.length / 2 - 0.6; z += 0.78) {
      for (const s of [-1, 1]) {
        if (s < 0 && z < DOOR.z1 + 0.4) continue;
        const cx = s * (xo - 0.5);
        span(cx - 0.42, cx + 0.42, Y.floor + 0.4, Y.floor + 0.5, z - 0.22, z + 0.2, seatMat, b);
        span(cx - 0.42, cx + 0.42, Y.floor + 0.5, Y.floor + 1.1, z + 0.16, z + 0.24, seatMat, b);
        span(cx - 0.3, cx + 0.3, Y.floor, Y.floor + 0.4, z - 0.05, z + 0.05, seatFrame, b);
      }
    }
    // Grab rails & poles.
    for (const s of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, spec.length - 1.6, 8), chrome);
      rail.rotation.x = Math.PI / 2;
      rail.position.set(s * 0.42, Y.roof - 0.2, 0.4);
      b.add(rail);
    }
    for (const z of [DOOR.z1 + 0.1, -1.2, 1.5, 3.8]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, Y.roof - Y.floor, 8), chrome);
      pole.position.set(-0.4, (Y.roof + Y.floor) / 2, z);
      b.add(pole);
    }
    // Engine hump beside the driver (front-engine bus), dashboard, driver seat.
    span(-0.35, 0.25, Y.floor, Y.floor + 0.55, zF + 0.25, zF + 1.4, mat('#6b5a45'), b);
    span(-xo + 0.05, xo - 0.05, Y.floor, Y.frontPanelTop + 0.12, zF + 0.05, zF + 0.55, mat('#2a2a2a', { roughness: 0.85 }), b);
    span(0.25, 1.0, Y.floor + 0.45, Y.floor + 0.55, -4.25, -3.8, mat('#3b2f2f'), b);
    span(0.25, 1.0, Y.floor + 0.55, Y.floor + 1.35, -3.82, -3.74, mat('#3b2f2f'), b);
    // Gauges on the dash.
    for (const dx of [0.45, 0.75]) {
      const g = new THREE.Mesh(new THREE.CircleGeometry(0.07, 20), mat('#f5f0e0', { emissive: '#332', emissiveIntensity: 0.2 }));
      g.position.set(dx, Y.frontPanelTop + 0.05, zF + 0.555);
      g.rotation.x = -0.5;
      b.add(g);
    }
    // Steering wheel (nearly horizontal like a real bus).
    this.steeringWheel = new THREE.Group();
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.022, 10, 32), darkTrim);
    this.steeringWheel.add(rim);
    for (let i = 0; i < 3; i++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 0.02), chrome);
      spoke.position.x = 0.12;
      const pivot = new THREE.Group();
      pivot.rotation.z = (i * Math.PI * 2) / 3 + Math.PI / 2;
      pivot.add(spoke);
      this.steeringWheel.add(pivot);
    }
    const holder = new THREE.Group();
    holder.position.set(DRIVER_EYE.x, Y.floor + 0.68, -4.72);
    holder.rotation.x = -1.05;
    holder.add(this.steeringWheel);
    b.add(holder);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.6, 8), darkTrim);
    column.position.set(DRIVER_EYE.x, Y.floor + 0.42, -4.85);
    column.rotation.x = 0.5;
    b.add(column);
    // Gear lever.
    const lever = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 6), chrome);
    lever.position.set(0.1, Y.floor + 0.25, -4.2);
    lever.rotation.x = -0.3;
    b.add(lever);
    // Colourful tassel garland across the windshield — every Dhaka bus has one.
    const rand = rng(seed + 99);
    const tasselColors = ['#ff2e63', '#ffd23f', '#08d9d6', '#ff9f1c', '#9b5de5', '#00f5d4'];
    for (let x = -xo + 0.15; x < xo - 0.1; x += 0.07) {
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.04 + rand() * 0.04, 0.006), mat(tasselColors[Math.floor(rand() * tasselColors.length)], { roughness: 0.4 }));
      t.position.set(x, Y.windshieldTop + 0.02 - Math.sin(((x + xo) / (2 * xo)) * Math.PI) * 0.05, zF + 0.08);
      b.add(t);
    }
  }

  private buildWheels(chrome: THREE.Material) {
    const tyreMat = mat('#1a1a1a', { roughness: 0.92 });
    const rimMat = mat('#c8102e', { roughness: 0.4, metalness: 0.3 });
    for (const st of this.vehicle.wheels) {
      const r = st.radius;
      const pos = new THREE.Group();
      const steer = new THREE.Group();
      const spin = new THREE.Group();
      pos.add(steer);
      steer.add(spin);
      const offsets = st.axle.dual ? [-0.15, 0.15] : [0];
      for (const off of offsets) {
        const tyre = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.28, 28), tyreMat);
        tyre.rotation.z = Math.PI / 2;
        tyre.position.x = off;
        tyre.castShadow = true;
        spin.add(tyre);
      }
      const outer = st.side * (st.axle.dual ? 0.15 + 0.142 : 0.142);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.58, r * 0.58, 0.02, 24), rimMat);
      rim.rotation.z = Math.PI / 2;
      rim.position.x = outer;
      spin.add(rim);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.2, r * 0.24, 0.06, 16), chrome);
      hub.rotation.z = Math.PI / 2;
      hub.position.x = outer + st.side * 0.03;
      spin.add(hub);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const nut = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.035, 0.035), chrome);
        nut.position.set(outer + st.side * 0.015, Math.cos(a) * r * 0.36, Math.sin(a) * r * 0.36);
        spin.add(nut);
      }
      this.root.add(pos);
      this.wheels.push({ state: st, pos, steer, spin });
    }
  }

  /** Update wheels, steering wheel and lights from the simulation. */
  update() {
    const v = this.vehicle;
    for (const w of this.wheels) {
      const s = w.state;
      w.pos.position.set(s.mount.x, s.mount.y - s.suspLength, s.mount.z);
      w.steer.rotation.y = -s.steerAngle;
      w.spin.rotation.x = -s.spin;
    }
    this.steeringWheel.rotation.z = -v.steerInput * Math.PI * 2.5;
    this.brakeMat.emissiveIntensity = v.appliedBrake > 0.05 ? 2.2 : 0.15;
    this.reverseMat.emissiveIntensity = v.drivetrain.displayGear < 0 ? 1.5 : 0;
    this.headMat.emissiveIntensity = v.drivetrain.engineOn ? 0.6 : 0.05;
  }
}
