import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { rng } from '../render/Livery';
import { concreteTexture, facadeTexture, groundTexture, hazardTexture, roadTexture, signTexture } from './textures';
import type { GameWorld, MinimapPoint, MinimapRoad, Pose, RoadInfo, SpawnOption } from './World';
import type { RegionOverview } from '@deshi/map';
import { disposeGroup } from './city/CityWorld';

type R = typeof RAPIER_NS;

export interface DynamicProp { body: RAPIER_NS.RigidBody; mesh: THREE.Object3D }

// "পরীক্ষা মাঠ" — the proving ground. Layout (metres, y up, -z north):
//   loop road: straights at x = ±50 (z −100…100) + semicircle ends, 9 m wide
//   speed breakers on the east straight, rough road + cone slalom in the infield,
//   12 % hill west of the loop, bus stop on the west straight, Dhaka skyline around.
export const SPAWN = { x: -52.2, y: 1.3, z: 60, yaw: 0 };
const ROAD_W = 9;
const ROUGH = { x0: -6, x1: 6, z0: -30, z1: 30 };

export class TestTrack implements GameWorld {
  readonly id = 'proving-ground';
  readonly nameBn = 'পরীক্ষা মাঠ';
  readonly spawns: SpawnOption[] = [{ id: 'depot', nameBn: 'ডিপো' }];
  readonly fog: [number, number] = [280, 1600];
  readonly props: DynamicProp[] = [];
  private scene = new THREE.Group();
  private colliders: RAPIER_NS.Collider[] = [];
  private loopPts: number[] = [];

  constructor(private R: R, private world: RAPIER_NS.World, parent: THREE.Scene) {
    parent.add(this.scene);
    this.ground();
    this.loopRoad();
    this.speedBreakers();
    this.roughRoad();
    this.hill();
    this.cones();
    this.busStop();
    this.signs();
    this.skyline();
    this.trees();
  }

  private fixed(desc: RAPIER_NS.ColliderDesc) {
    const c = this.world.createCollider(desc.setFriction(1.0));
    this.colliders.push(c);
    return c;
  }

  spawn(): Pose { return { x: SPAWN.x, y: SPAWN.y, z: SPAWN.z, yaw: SPAWN.yaw }; }
  async prepare() { /* everything is built up front */ }
  update() { this.syncProps(); }
  roadPose(): Pose | null { return null; }
  roadAt(x: number, _y: number, z: number): RoadInfo | null {
    const onLoop = Math.abs(Math.abs(x) - 50) < 6 && Math.abs(z) <= 100;
    return onLoop ? { nameBn: 'পরীক্ষা মাঠের রাস্তা', kind: 'secondary' } : null;
  }
  minimapRoads(): MinimapRoad[] { return [{ kind: 'secondary', width: ROAD_W, pts: this.loopPts }]; }
  minimapPoints(): MinimapPoint[] { return [{ kind: 'stop', x: -57.5, z: -40, nameBn: 'বাস স্টপ' }]; }
  async overview(): Promise<RegionOverview> {
    const pts: number[] = [];
    for (let i = 0; i < this.loopPts.length; i += 3) pts.push(this.loopPts[i], this.loopPts[i + 2]);
    return {
      format: 1, bounds: [-200, -220, 120, 220],
      roads: [{ kind: 'secondary', w: ROAD_W, name: 'পরীক্ষা মাঠের রাস্তা', pts }],
      areas: [],
      labels: [{ kind: 'stop', nameBn: 'বাস স্টপ', x: -57.5, z: -40 }, { kind: 'spawn', nameBn: 'ডিপো', x: -78, z: 62 }, { kind: 'landmark', nameBn: '১২% ঢাল', x: -130, z: -20 }],
    };
  }

  dispose() {
    for (const c of this.colliders) this.world.removeCollider(c, false);
    for (const p of this.props) this.world.removeRigidBody(p.body);
    disposeGroup(this.scene);
  }

  private ground() {
    const R = this.R;
    // Four slabs around the rough-road hole (top surface at y = 0).
    const E = 1500;
    const slab = (x0: number, x1: number, z0: number, z1: number) =>
      this.fixed(R.ColliderDesc.cuboid((x1 - x0) / 2, 1, (z1 - z0) / 2).setTranslation((x0 + x1) / 2, -1, (z0 + z1) / 2));
    slab(-E, ROUGH.x0, -E, E);
    slab(ROUGH.x1, E, -E, E);
    slab(ROUGH.x0, ROUGH.x1, -E, ROUGH.z0);
    slab(ROUGH.x0, ROUGH.x1, ROUGH.z1, E);

    // Visual ground with the same hole, so potholes are not hidden under it.
    const tex = groundTexture();
    const groundMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 });
    const tile = 6;
    const plane = (x0: number, x1: number, z0: number, z1: number) => {
      const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
      const uv = geo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        // World-anchored UVs so the four pieces tile seamlessly.
        uv.setXY(i, (x0 + uv.getX(i) * (x1 - x0)) / tile, (z1 - uv.getY(i) * (z1 - z0)) / tile);
      }
      const g = new THREE.Mesh(geo, groundMat);
      g.rotation.x = -Math.PI / 2;
      g.position.set((x0 + x1) / 2, -0.005, (z0 + z1) / 2);
      g.receiveShadow = true;
      this.scene.add(g);
    };
    plane(-E, ROUGH.x0, -E, E);
    plane(ROUGH.x1, E, -E, E);
    plane(ROUGH.x0, ROUGH.x1, -E, ROUGH.z0);
    plane(ROUGH.x0, ROUGH.x1, ROUGH.z1, E);

    // Concrete depot apron around the spawn.
    const ct = concreteTexture();
    ct.repeat.set(6, 10);
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(36, 70), new THREE.MeshStandardMaterial({ map: ct, roughness: 0.9 }));
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(-78, 0.004, 62);
    apron.receiveShadow = true;
    this.scene.add(apron);
    // Parking bay lines.
    const lineMat = new THREE.MeshStandardMaterial({ color: '#f1efe6', roughness: 0.8 });
    for (let i = 0; i <= 6; i++) {
      const l = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 14), lineMat);
      l.rotation.x = -Math.PI / 2;
      l.position.set(-92 + i * 4.2, 0.01, 40);
      this.scene.add(l);
    }
  }

  /** Rounded-rectangle loop road. */
  private loopRoad() {
    const pts: THREE.Vector2[] = [];
    const add = (x: number, z: number) => pts.push(new THREE.Vector2(x, z));
    for (let z = 100; z > -100; z -= 2) add(-50, z);
    for (let a = 0; a < Math.PI; a += 0.04) add(-50 * Math.cos(a), -100 - 50 * Math.sin(a));
    for (let z = -100; z < 100; z += 2) add(50, z);
    for (let a = 0; a < Math.PI; a += 0.04) add(50 * Math.cos(a), 100 + 50 * Math.sin(a));
    this.scene.add(roadRibbon(pts, ROAD_W, true));
    this.loopPts = [...pts, pts[0]].flatMap((p) => [p.x, 0, p.y]);
    // Connector to the depot.
    this.scene.add(roadRibbon([new THREE.Vector2(-60, 70), new THREE.Vector2(-54.5, 70)], ROAD_W, false));
  }

  private speedBreakers() {
    const R = this.R;
    const tex = hazardTexture();
    tex.repeat.set(4, 1);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7 });
    const radius = 0.9, sink = 0.78; // 12 cm tall, ~2.8 m long: a classic Dhaka "speed breaker"
    for (const z of [-40, 0, 40]) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2));
      this.fixed(R.ColliderDesc.cylinder(ROAD_W / 2, radius).setTranslation(50, -sink, z).setRotation(q));
      const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, ROAD_W, 48, 1, true, 0, Math.PI * 2), mat);
      m.quaternion.copy(q);
      m.position.set(50, -sink, z);
      m.receiveShadow = true;
      this.scene.add(m);
    }
  }

  /** Broken road with potholes and puddles. */
  private roughRoad() {
    const R = this.R;
    const { x0, x1, z0, z1 } = ROUGH;
    const res = 0.25;
    const nx = Math.round((x1 - x0) / res) + 1, nz = Math.round((z1 - z0) / res) + 1;
    const r = rng(77);
    const holes = Array.from({ length: 22 }, () => ({
      x: x0 + 1 + r() * (x1 - x0 - 2), z: z0 + 2 + r() * (z1 - z0 - 4), rad: 0.4 + r() * 1.0, d: 0.05 + r() * 0.11,
    }));
    const height = (x: number, z: number) => {
      const edge = Math.min(x - x0, x1 - x, z - z0, z1 - z) / 0.8;
      const fade = Math.min(1, Math.max(0, edge));
      let h = 0.015 * Math.sin(x * 2.1) * Math.sin(z * 1.7) + 0.01 * Math.sin(z * 5.3 + x);
      for (const p of holes) {
        const d2 = ((x - p.x) ** 2 + (z - p.z) ** 2) / (p.rad * p.rad);
        if (d2 < 1) h -= p.d * (1 - d2) * (1 - d2);
      }
      return h * fade;
    };
    const verts = new Float32Array(nx * nz * 3);
    const colors = new Float32Array(nx * nz * 3);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * res, z = z0 + j * res, h = height(x, z);
        const k = (j * nx + i) * 3;
        verts[k] = x; verts[k + 1] = h; verts[k + 2] = z;
        const wet = h < -0.04 ? 1 : 0;
        const base = 0.36 + 0.06 * Math.sin(x * 3 + z * 2) + h * 1.5;
        colors[k] = base * (wet ? 0.55 : 1); colors[k + 1] = base * (wet ? 0.6 : 0.97); colors[k + 2] = base * (wet ? 0.7 : 0.92);
      }
    }
    const idx: number[] = [];
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    this.fixed(R.ColliderDesc.trimesh(verts, new Uint32Array(idx)));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
    m.receiveShadow = true;
    this.scene.add(m);
  }

  /** 12 % hill with a flat top for hill-start practice. */
  private hill() {
    const R = this.R;
    const xc = -130, half = 5.5;
    const raw = (z: number) => {
      if (z < -70) return 0;
      if (z < -30) return ((z + 70) / 40) * 4.8;
      if (z < -10) return 4.8;
      if (z < 30) return 4.8 - ((z + 10) / 40) * 4.8;
      return 0;
    };
    const zs: number[] = [], hs: number[] = [];
    for (let z = -76; z <= 36; z += 0.5) {
      let acc = 0, n = 0;
      for (let s = -3; s <= 3; s += 0.5) { acc += raw(z + s); n++; }
      zs.push(z); hs.push(acc / n);
    }
    const verts: number[] = [];
    const idx: number[] = [];
    const n = zs.length;
    // 4 verts per slice: top-left, top-right, bottom-left, bottom-right.
    for (let i = 0; i < n; i++) {
      verts.push(xc - half, hs[i], zs[i], xc + half, hs[i], zs[i], xc - half, 0, zs[i], xc + half, 0, zs[i]);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = i * 4, b = (i + 1) * 4;
      idx.push(a, b, a + 1, a + 1, b, b + 1); // top
      idx.push(a + 2, b + 2, a, a, b + 2, b); // left side
      idx.push(a + 1, b + 1, a + 3, a + 3, b + 1, b + 3); // right side
    }
    const v32 = new Float32Array(verts);
    this.fixed(R.ColliderDesc.trimesh(v32, new Uint32Array(idx)));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(v32, 3));
    const uv = new Float32Array((verts.length / 3) * 2);
    for (let i = 0; i < n; i++) {
      const base = i * 8;
      uv.set([0, zs[i] / 6, 1, zs[i] / 6, 0, zs[i] / 6, 1, zs[i] / 6], base);
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const ct = concreteTexture();
    ct.repeat.set(2, 1);
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: ct, roughness: 0.9, side: THREE.DoubleSide }));
    m.castShadow = m.receiveShadow = true;
    this.scene.add(m);
    // Kerbs on top edges.
    const kerb = new THREE.MeshStandardMaterial({ color: '#d8d4c8' });
    for (let i = 0; i < n - 1; i += 4) {
      for (const s of [-1, 1]) {
        const k = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.25, 2), i % 8 === 0 ? kerb : new THREE.MeshStandardMaterial({ color: '#202020' }));
        k.position.set(xc + s * (half - 0.12), (hs[i] + hs[Math.min(i + 4, n - 1)]) / 2 + 0.12, zs[i] + 1);
        k.rotation.x = -Math.atan2(hs[Math.min(i + 4, n - 1)] - hs[i], 2);
        this.scene.add(k);
      }
    }
    const sign = this.board(['১২% ঢাল', 'পাহাড়ে থামা ও চলা অনুশীলন'], 6, 3, '#14532d');
    sign.position.set(xc + 8, 3.5, -80);
    sign.rotation.y = Math.PI * 0.85;
    this.scene.add(sign);
  }

  private cones() {
    const R = this.R;
    const geo = new THREE.ConeGeometry(0.2, 0.75, 16);
    const mat = new THREE.MeshStandardMaterial({ color: '#ff5a1f', roughness: 0.6 });
    const band = new THREE.MeshStandardMaterial({ color: '#f5f5f5', roughness: 0.5 });
    for (let z = -60; z <= 60; z += 13) {
      const body = this.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(-25, 0.375, z).setCanSleep(true));
      this.world.createCollider(R.ColliderDesc.cone(0.375, 0.2).setDensity(95).setFriction(0.8), body);
      const g = new THREE.Group();
      const c = new THREE.Mesh(geo, mat);
      c.castShadow = true;
      g.add(c);
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.13, 0.1, 16), band);
      b.position.y = 0.05;
      g.add(b);
      this.scene.add(g);
      this.props.push({ body, mesh: g });
    }
  }

  private busStop() {
    const g = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({ color: '#2f6f4f', roughness: 0.5, metalness: 0.4 });
    for (const [x, z] of [[-1, -3], [-1, 3], [1, -3], [1, 3]]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 8), steel);
      p.position.set(x, 1.3, z);
      p.castShadow = true;
      g.add(p);
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 7), new THREE.MeshStandardMaterial({ color: '#c9302c', roughness: 0.6 }));
    roof.position.y = 2.65;
    roof.castShadow = true;
    g.add(roof);
    const bench = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 5), new THREE.MeshStandardMaterial({ color: '#8b8b8b' }));
    bench.position.set(0.6, 0.5, 0);
    g.add(bench);
    const sign = this.board(['বাস স্টপ', 'পরীক্ষা মাঠ'], 2.4, 1.2, '#0f5132');
    sign.position.set(0, 3.4, 0);
    sign.rotation.y = Math.PI / 2;
    g.add(sign);
    g.position.set(-57.5, 0, -40);
    this.scene.add(g);
    // Bus bay markings.
    const bay = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 16), new THREE.MeshStandardMaterial({ color: '#f5d000' }));
    bay.rotation.x = -Math.PI / 2;
    bay.position.set(-55.2, 0.02, -40);
    this.scene.add(bay);
  }

  private signs() {
    const bb = this.board(['দেশী বাস সিম', 'পরীক্ষা মাঠ — বাস চালানো শিখুন'], 14, 6, '#7a1020');
    bb.position.set(-70, 7, 80);
    bb.rotation.y = Math.PI * 0.75;
    this.scene.add(bb);
    const ad = this.board(['গরম চা', 'খান আর আস্তে চালান'], 10, 5, '#1e3a8a');
    ad.position.set(70, 6, -20);
    ad.rotation.y = -Math.PI / 2;
    this.scene.add(ad);
    const slow = this.board(['সামনে স্পিড ব্রেকার', 'গতি কমান'], 4, 2, '#b45309');
    slow.position.set(56, 2.5, 60);
    slow.rotation.y = -Math.PI / 2;
    this.scene.add(slow);
  }

  /** Billboard on two posts. */
  private board(lines: string[], w: number, h: number, bg: string) {
    const g = new THREE.Group();
    const tex = signTexture(
      lines.map((t, i) => ({ text: t, font: i === 0 ? '800 150px "Baloo Da 2", sans-serif' : '600 72px "Noto Sans Bengali", sans-serif', color: i === 0 ? '#ffffff' : '#ffe8a3' })),
      bg,
    );
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, side: THREE.DoubleSide }));
    face.castShadow = true;
    g.add(face);
    const post = new THREE.MeshStandardMaterial({ color: '#555', metalness: 0.5 });
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 20, 8), post);
      p.position.set(s * w * 0.35, -10 - h / 2 + 0.5, -0.05);
      g.add(p);
    }
    return g;
  }

  /** Ring of dense Dhaka-style buildings with rooftop water tanks. */
  private skyline() {
    const R = this.R;
    const r = rng(5);
    const palette = ['#d9c7a3', '#c9b8a6', '#e3d5b8', '#b9a48a', '#d4c4c4', '#a7b5a0', '#e8dcc2', '#c2a98c'];
    const mats = palette.map((c, i) => new THREE.MeshStandardMaterial({ map: facadeTexture(c, 100 + i), roughness: 0.9 }));
    const roofMat = new THREE.MeshStandardMaterial({ color: '#7d766a', roughness: 1 });
    const tankMat = new THREE.MeshStandardMaterial({ color: '#2b2b2b', roughness: 0.7 });
    for (let i = 0; i < 140; i++) {
      const ang = r() * Math.PI * 2;
      const dist = 240 + r() * 260;
      const x = Math.cos(ang) * dist, z = Math.sin(ang) * dist * 1.2;
      if (x < -100 && x > -170 && Math.abs(z) < 120) continue;
      const w = 10 + r() * 18, d = 10 + r() * 18, h = 10 + r() * (dist > 380 ? 70 : 40);
      const m = mats[Math.floor(r() * mats.length)];
      const map = m.map!.clone();
      map.repeat.set(w / 12, h / 24);
      map.needsUpdate = true;
      const bm = new THREE.MeshStandardMaterial({ map, roughness: 0.9 });
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [bm, bm, roofMat, roofMat, bm, bm]);
      b.position.set(x, h / 2, z);
      b.rotation.y = r() * 0.3;
      b.castShadow = dist < 300;
      b.receiveShadow = true;
      this.scene.add(b);
      if (r() < 0.8) {
        const t = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 1.6, 10), tankMat);
        t.position.set(x + (r() - 0.5) * w * 0.5, h + 0.8, z + (r() - 0.5) * d * 0.5);
        this.scene.add(t);
      }
      this.fixed(R.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(x, h / 2, z).setRotation(b.quaternion));
    }
  }

  private trees() {
    const r = rng(9);
    const n = 70;
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.28, 4, 6), new THREE.MeshStandardMaterial({ color: '#5a4030' }), n);
    const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.6, 1), new THREE.MeshStandardMaterial({ color: '#3f6b2a', roughness: 0.9, flatShading: true }), n);
    const m = new THREE.Matrix4();
    let i = 0;
    while (i < n) {
      const side = r() < 0.5 ? -1 : 1;
      const x = side * (60 + r() * 30), z = -150 + r() * 300;
      if (x < -55 && x > -100 && z > 25 && z < 100) continue; // keep depot clear
      const s = 0.8 + r() * 0.6;
      m.compose(new THREE.Vector3(x, 2 * s, z), new THREE.Quaternion(), new THREE.Vector3(s, s, s));
      trunk.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(x, 5 * s, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r() * 6, 0)), new THREE.Vector3(s, s * 0.85, s));
      crown.setMatrixAt(i, m);
      i++;
    }
    trunk.castShadow = crown.castShadow = true;
    this.scene.add(trunk, crown);
  }

  /** Copy dynamic prop transforms from physics. */
  syncProps() {
    for (const p of this.props) {
      const t = p.body.translation(), q = p.body.rotation();
      p.mesh.position.set(t.x, t.y, t.z);
      p.mesh.quaternion.set(q.x, q.y, q.z, q.w);
    }
  }
}

/** Ribbon mesh along a 2D centreline (x, z) at ground level. */
function roadRibbon(pts: THREE.Vector2[], width: number, closed: boolean) {
  const n = pts.length;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  let dist = 0;
  for (let i = 0; i < n; i++) {
    const prev = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const next = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const dir = next.clone().sub(prev).normalize();
    const nrm = new THREE.Vector2(-dir.y, dir.x).multiplyScalar(width / 2);
    if (i > 0) dist += pts[i].distanceTo(pts[i - 1]);
    pos.push(pts[i].x + nrm.x, 0.015, pts[i].y + nrm.y, pts[i].x - nrm.x, 0.015, pts[i].y - nrm.y);
    uv.push(0, dist / 12, 1, dist / 12);
  }
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = i * 2, b = ((i + 1) % n) * 2;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: roadTexture(), roughness: 0.88, side: THREE.DoubleSide }));
  mesh.receiveShadow = true;
  return mesh;
}
