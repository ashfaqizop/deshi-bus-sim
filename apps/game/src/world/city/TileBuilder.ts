import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Building, LineFeature, PointFeature, Road, TileData } from '@deshi/map';
import { Batch, ColliderSink, hash01, pairs3, polylineFrames, triangulate, type V3 } from './geom';
import type { CityMaterials } from './cityTextures';

export interface BuiltTile {
  group: THREE.Group;
  collider: ColliderSink;
  /** Vertical cylinders (x, z, radius, height) for poles, trees, lamps. */
  posts: [number, number, number, number][];
  /** Speed breakers across roads (OSM traffic_calming). */
  bumps: Bump[];
}

/** A Dhaka speed breaker: a low cylinder segment lying across the road. */
export interface Bump { x: number; z: number; yaw: number; width: number }
export const BUMP = { radius: 0.9, sink: 0.78 }; // ≈12 cm high, ≈2.8 m long

/** Rotation that lays a cylinder (y axis) across a road heading `yaw`. */
export function bumpQuat(yaw: number) {
  return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw)));
}

const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
const PED = new Set(['footway', 'path', 'cycleway', 'steps', 'pedestrian']);
const POLE_ROADS = new Set(['secondary', 'tertiary', 'residential', 'unclassified', 'living_street']);
const LAMP_ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary']);

// Layer heights above the bare ground plane (y = 0). Spaced far enough apart to never flicker.
// Physics ground is at ROAD_Y, so wheels sit exactly on the asphalt.
export const ROAD_Y = 0.1;
const Y_AREA = 0.02, Y_WATER = 0.07, Y_FOOT = 0.085, Y_ROAD = ROAD_Y, Y_JUNCTION = 0.114, KERB = 0.16;

// ---------- shared prop geometry (vertex coloured, built once) ----------
function coloured(parts: { geo: THREE.BufferGeometry; color: string; m: THREE.Matrix4 }[]) {
  const geos = parts.map(({ geo, color, m }) => {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(m);
    g.deleteAttribute('uv');
    const c = new THREE.Color(color);
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  });
  return mergeGeometries(geos)!;
}
const M = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));

let PROPS: Record<string, THREE.BufferGeometry> | null = null;
function props() {
  if (PROPS) return PROPS;
  const cyl = (r: number, h: number, s = 8) => new THREE.CylinderGeometry(r, r, h, s);
  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
  PROPS = {
    tree: coloured([
      { geo: new THREE.CylinderGeometry(0.16, 0.26, 3.4, 6), color: '#5a4030', m: M(0, 1.7, 0) },
      { geo: new THREE.IcosahedronGeometry(2.4, 1), color: '#3d6b2a', m: M(0, 4.6, 0, 0, 0, 0, 1, 0.85, 1) },
      { geo: new THREE.IcosahedronGeometry(1.6, 1), color: '#4a7d33', m: M(0.9, 5.4, 0.4) },
    ]),
    palm: coloured([
      { geo: new THREE.CylinderGeometry(0.14, 0.22, 7, 6), color: '#7a6247', m: M(0, 3.5, 0) },
      ...[0, 1, 2, 3, 4, 5].map((i) => ({ geo: box(0.5, 0.06, 3.2), color: '#4f8a2e', m: M(Math.sin(i) * 1.2, 6.9, Math.cos(i) * 1.2, -0.5, i, 0) })),
    ]),
    pole: coloured([
      { geo: new THREE.CylinderGeometry(0.11, 0.17, 9, 6), color: '#a8a39a', m: M(0, 4.5, 0) },
      { geo: box(1.8, 0.12, 0.12), color: '#6b6b6b', m: M(0, 8.2, 0) },
      { geo: box(1.2, 0.1, 0.1), color: '#6b6b6b', m: M(0, 7.6, 0) },
    ]),
    poleTransformer: coloured([
      { geo: new THREE.CylinderGeometry(0.11, 0.17, 9, 6), color: '#a8a39a', m: M(0, 4.5, 0) },
      { geo: box(1.8, 0.12, 0.12), color: '#6b6b6b', m: M(0, 8.2, 0) },
      { geo: cyl(0.35, 0.9, 10), color: '#5d6a5e', m: M(0.3, 6.3, 0.2) },
      { geo: box(0.5, 0.6, 0.3), color: '#3f3f3f', m: M(-0.2, 2.2, 0.15) },
    ]),
    lamp: coloured([
      { geo: new THREE.CylinderGeometry(0.08, 0.13, 9, 6), color: '#7d8287', m: M(0, 4.5, 0) },
      { geo: box(0.08, 0.08, 2.4), color: '#7d8287', m: M(0, 8.9, -1.1) },
      { geo: box(0.35, 0.12, 0.6), color: '#e9e4c8', m: M(0, 8.82, -2.2) },
    ]),
    signal: coloured([
      { geo: cyl(0.09, 4.2), color: '#3a3f44', m: M(0, 2.1, 0) },
      { geo: box(0.34, 1.0, 0.3), color: '#1d1f22', m: M(0, 3.7, -0.15) },
      { geo: new THREE.SphereGeometry(0.1, 8, 6), color: '#e63946', m: M(0, 4.05, -0.32) },
      { geo: new THREE.SphereGeometry(0.1, 8, 6), color: '#f2c200', m: M(0, 3.72, -0.32) },
      { geo: new THREE.SphereGeometry(0.1, 8, 6), color: '#1fbf75', m: M(0, 3.39, -0.32) },
    ]),
    shelter: coloured([
      ...[[-2.6, 0.7], [2.6, 0.7], [-2.6, -0.9], [2.6, -0.9]].map(([x, z]) => ({ geo: cyl(0.05, 2.6), color: '#2f6f4f', m: M(x, 1.3, z) })),
      { geo: box(5.8, 0.12, 2.4), color: '#c9302c', m: M(0, 2.66, -0.1, 0.06, 0, 0) },
      { geo: box(4.6, 0.08, 0.45), color: '#8b8b8b', m: M(0, 0.5, 0.45) },
      { geo: box(5.4, 1.4, 0.04), color: '#3d7a5b', m: M(0, 1.6, 0.85) },
    ]),
    tank: coloured([
      { geo: cyl(0.85, 1.5, 10), color: '#2b2b2b', m: M(0, 0.75, 0) },
      { geo: cyl(0.88, 0.08, 10), color: '#3a3a3a', m: M(0, 1.52, 0) },
    ]),
    stairRoom: coloured([
      { geo: box(3, 2.6, 3), color: '#a49d90', m: M(0, 1.3, 0) },
      { geo: box(0.9, 2, 0.05), color: '#5b4a3a', m: M(0, 1, -1.52) },
    ]),
    minaret: coloured([
      { geo: cyl(0.6, 14, 10), color: '#f1ede2', m: M(0, 7, 0) },
      { geo: new THREE.SphereGeometry(0.85, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), color: '#2e7d5b', m: M(0, 14, 0) },
      { geo: cyl(0.85, 0.3, 10), color: '#d9d2bd', m: M(0, 10, 0) },
    ]),
    pierColumn: coloured([{ geo: new THREE.CylinderGeometry(1.1, 1.25, 1, 20), color: '#8f8c86', m: M(0, 0.5, 0) }]),
    pierCap: coloured([
      { geo: box(9.4, 1.0, 2.4), color: '#96938c', m: M(0, 0.2, 0) },
      { geo: box(6.0, 0.6, 2.2), color: '#8f8c86', m: M(0, -0.6, 0) },
    ]),
    ocsMast: coloured([
      { geo: box(0.22, 6.2, 0.22), color: '#7d848b', m: M(0, 3.1, 0) },
      { geo: box(2.6, 0.12, 0.12), color: '#7d848b', m: M(1.3, 5.9, 0) },
      { geo: box(2.2, 0.08, 0.08), color: '#7d848b', m: M(1.1, 5.0, 0, 0, 0, 0.35) },
    ]),
    stationColumn: coloured([{ geo: new THREE.CylinderGeometry(0.55, 0.6, 1, 14), color: '#c9c6bf', m: M(0, 0.5, 0) }]),
    pillar: coloured([{ geo: box(1.4, 1, 1.4), color: '#b3ada2', m: M(0, 0.5, 0) }, { geo: box(2.6, 0.6, 1.6), color: '#a39d92', m: M(0, 0.98, 0) }]),
  };
  return PROPS;
}

class Instances {
  private lists = new Map<string, THREE.Matrix4[]>();
  add(kind: string, x: number, y: number, z: number, rotY = 0, s = 1) {
    this.addMatrix(kind, M(x, y, z, 0, rotY, 0, s, s, s));
  }
  addMatrix(kind: string, m: THREE.Matrix4) {
    let l = this.lists.get(kind);
    if (!l) this.lists.set(kind, (l = []));
    l.push(m);
  }
  build(group: THREE.Group, mat: THREE.Material) {
    const P = props();
    for (const [kind, list] of this.lists) {
      const im = new THREE.InstancedMesh(P[kind], mat, list.length);
      list.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = kind !== 'tank';
      im.receiveShadow = false;
      im.computeBoundingSphere();
      group.add(im);
    }
  }
}

/** Signboards for named shops/places, drawn into one atlas texture per tile. */
class SignAtlas {
  private ctx: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;
  private n = 0;
  readonly batch = new Batch();
  static readonly COLORS = ['#c1121f', '#1d7a4a', '#1c4fa8', '#b45309', '#6a2c91', '#0f766e', '#be185d', '#14532d'];
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024; this.canvas.height = 1024;
    this.ctx = this.canvas.getContext('2d')!;
  }
  get full() { return this.n >= 64; }
  add(text: string, x: number, y: number, z: number, yaw: number, seed: number, w = 3.2, h = 0.8, colour?: string) {
    if (this.full) return;
    const col = this.n % 4, row = Math.floor(this.n / 4);
    this.n++;
    const ctx = this.ctx, px = col * 256, py = row * 64;
    ctx.fillStyle = colour ?? SignAtlas.COLORS[Math.floor(hash01(seed, 9) * SignAtlas.COLORS.length)];
    ctx.fillRect(px, py, 256, 64);
    ctx.strokeStyle = '#ffd23f';
    ctx.lineWidth = 3;
    ctx.strokeRect(px + 3, py + 3, 250, 58);
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 30px "Baloo Da 2", "Noto Sans Bengali", sans-serif';
    ctx.fillText(text, px + 128, py + 34, 236);
    // Board facing the road: normal = direction toward the road.
    const fx = Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = -fz, rz = fx; // board's horizontal axis
    const cx = x - fx * 0.2, cz = z - fz * 0.2;
    const a: V3 = [cx - rx * w / 2, y, cz - rz * w / 2], b: V3 = [cx + rx * w / 2, y, cz + rz * w / 2];
    const c: V3 = [b[0], y + h, b[2]], d: V3 = [a[0], y + h, a[2]];
    const u0 = px / 1024, u1 = (px + 256) / 1024, v0 = 1 - (py + 64) / 1024, v1 = 1 - py / 1024;
    this.batch.quad(a, b, c, d, [u1, v0], [u0, v0], [u0, v1], [u1, v1]);
  }
  build(group: THREE.Group) {
    if (!this.n) return;
    const tex = new THREE.CanvasTexture(this.canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.6 });
    mat.userData.perTile = true;
    const mesh = new THREE.Mesh(this.batch.toGeometry(), mat);
    group.add(mesh);
  }
}

/**
 * Builds one tile. A generator so the streamer can spread work over several frames.
 */
export function* buildTile(t: TileData, mats: CityMaterials, size: number): Generator<void, BuiltTile> {
  const group = new THREE.Group();
  group.name = `tile ${t.id}`;
  const col = new ColliderSink();
  const posts: BuiltTile['posts'] = [];
  const bumps: Bump[] = [];
  const inst = new Instances();
  const batches = new Map<THREE.Material, Batch>();
  const batch = (m: THREE.Material) => { let b = batches.get(m); if (!b) batches.set(m, (b = new Batch())); return b; };

  // Ground under the tile.
  const x0 = t.i * size, z0 = t.j * size;
  batch(mats.ground).quad([x0, 0, z0 + size], [x0 + size, 0, z0 + size], [x0 + size, 0, z0], [x0, 0, z0],
    [x0 / 10, -(z0 + size) / 10], [(x0 + size) / 10, -(z0 + size) / 10], [(x0 + size) / 10, -z0 / 10], [x0 / 10, -z0 / 10]);

  // ---- areas ----
  t.areas.forEach((a, k) => {
    const m = mats.areas.get(a.kind) ?? mats.areas.get('other')!;
    const y = a.kind === 'water' ? Y_WATER : Y_AREA + Math.min(k, 30) * 0.0015;
    const b = batch(m);
    for (const [p, q, r] of triangulate(a.outer, a.holes)) {
      b.tri([p[0], y, p[1]], [q[0], y, q[1]], [r[0], y, r[1]], [p[0] / 8, -p[1] / 8], [q[0] / 8, -q[1] / 8], [r[0] / 8, -r[1] / 8]);
    }
    // Trees inside parks and woods (deterministic).
    if (a.kind === 'park' || a.kind === 'wood') {
      const tris = triangulate(a.outer, a.holes);
      for (const [p, q, r] of tris) {
        const area = Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1])) / 2;
        const n = Math.floor(area / (a.kind === 'wood' ? 90 : 220) + hash01(a.id + Math.floor(p[0]), 5));
        for (let s = 0; s < n; s++) {
          let u = hash01(a.id * 31 + s * 7 + Math.floor(p[0] * 3), 1), v = hash01(a.id * 17 + s * 13 + Math.floor(p[1] * 3), 2);
          if (u + v > 1) { u = 1 - u; v = 1 - v; }
          const x = p[0] + (q[0] - p[0]) * u + (r[0] - p[0]) * v, z = p[1] + (q[1] - p[1]) * u + (r[1] - p[1]) * v;
          const sc = 0.8 + hash01(s + a.id, 3) * 0.7;
          inst.add(hash01(s, a.id % 97) < 0.15 ? 'palm' : 'tree', x, 0, z, hash01(s, 4) * 6, sc);
          posts.push([x, z, 0.3, 4]);
        }
      }
    }
  });
  yield;

  // ---- roads ----
  const wirePoles: WirePole[] = [];
  overheadDecks = deckIndex(t);
  motorSegs = motorIndex(t);
  for (const r of t.roads) buildRoad(r, mats, batch, col, inst, posts, wirePoles);
  yield;

  // ---- junctions ----
  for (const j of t.junctions) {
    const y = j.y + Y_JUNCTION;
    const b = batch(PED.has(j.kind) ? mats.sidewalk : mats.junction);
    const n = j.poly.length / 2;
    for (let k = 0; k < n; k++) {
      const a: V3 = [j.poly[k * 2], y, j.poly[k * 2 + 1]];
      const c: V3 = [j.poly[((k + 1) % n) * 2], y, j.poly[((k + 1) % n) * 2 + 1]];
      const ctr: V3 = [j.x, y, j.z];
      // Fan triangle, oriented to face up.
      const ny = (a[2] - ctr[2]) * (c[0] - ctr[0]) - (a[0] - ctr[0]) * (c[2] - ctr[2]);
      const uv = (p: V3): [number, number] => [p[0] / 10, -p[2] / 10];
      if (ny >= 0) b.tri(ctr, a, c, uv(ctr), uv(a), uv(c)); else b.tri(ctr, c, a, uv(ctr), uv(c), uv(a));
      if (j.y > 1.5) { if (ny >= 0) col.tri(ctr, a, c); else col.tri(ctr, c, a); }
    }
    if (j.signals && j.y < 1) {
      for (const k of [0, Math.floor(n / 2)]) {
        const px = j.poly[k * 2], pz = j.poly[k * 2 + 1];
        const yaw = Math.atan2(j.x - px, -(j.z - pz));
        inst.add('signal', px, 0, pz, -yaw);
        posts.push([px, pz, 0.15, 4]);
      }
    }
  }
  yield;

  // ---- buildings ----
  const signs = new SignAtlas();
  for (const bd of t.buildings) {
    if (bd.kind === 'station') buildStation(bd, mats, batch, inst, posts, signs);
    else buildBuilding(bd, mats, batch, col, inst);
  }
  yield;

  // ---- lines ----
  for (const l of t.lines) buildLine(l, mats, batch, col, group, inst, posts);

  // ---- points ----
  for (const p of t.points) {
    if (p.kind === 'bump') bumps.push({ x: p.x, z: p.z, yaw: p.yaw, width: (p.width ?? 7) + 0.4 });
    else buildPoint(p, inst, posts, signs);
  }
  for (const b of bumps) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(BUMP.radius, BUMP.radius, b.width, 32, 1, true), mats.hazard);
    m.quaternion.copy(bumpQuat(b.yaw));
    m.position.set(b.x, -BUMP.sink + Y_ROAD, b.z);
    m.receiveShadow = true;
    group.add(m);
  }
  signs.build(group);

  // ---- assemble ----
  for (const [m, b] of batches) {
    if (b.empty) continue;
    const mesh = new THREE.Mesh(b.toGeometry(), m);
    mesh.receiveShadow = true;
    mesh.castShadow = m === mats.pillar || m === mats.deck || m === mats.soffit || m === mats.deckFascia || m === mats.barrier || mats.facades.includes(m as THREE.MeshStandardMaterial) || mats.shopfronts.includes(m as THREE.MeshStandardMaterial);
    group.add(mesh);
  }
  inst.build(group, mats.props);
  buildWires(t, group, mats, wirePoles);
  return { group, collider: col, posts, bumps };
}

// --------------------------------------------------------------------------------------------
function buildRoad(r: Road, mats: CityMaterials, batch: (m: THREE.Material) => Batch, col: ColliderSink, inst: Instances, posts: BuiltTile['posts'], wirePoles: WirePole[]) {
  const pts = pairs3(r.pts);
  if (pts.length < 2) return;
  const fr = polylineFrames(pts);
  const hw = r.width / 2;
  const ped = PED.has(r.kind);
  const mat = r.kind === 'pedestrian' ? mats.sidewalk : ped ? mats.footway : r.minor ? mats.junction : mats.road(r.lanes, r.oneway, MAJOR.has(r.kind) && r.lanes >= 2);
  // Bigger roads draw on top where pieces overlap; a tiny per-way offset separates equals.
  const yOff = ped ? Y_FOOT : Y_ROAD + (MAJOR.has(r.kind) ? 0.006 : 0) + hash01(r.id, 13) * 0.003;
  const b = batch(mat);
  const at = (i: number, off: number, dy = 0): V3 => {
    const f = fr[i], p = pts[i];
    return [p[0] + f.n[0] * off * f.miter, p[1] + yOff + dy, p[2] + f.n[1] * off * f.miter];
  };
  const v = (i: number) => (r.d0 + fr[i].along) / 12;
  for (let i = 0; i < pts.length - 1; i++) {
    const L0 = at(i, hw), R0 = at(i, -hw), L1 = at(i + 1, hw), R1 = at(i + 1, -hw);
    b.quad(L0, R0, R1, L1, [0, v(i)], [1, v(i)], [1, v(i + 1)], [0, v(i + 1)]);
    if (r.elevated) col.quad(L0, R0, R1, L1);
  }

  const elevatedPiece = r.elevated && pts.some((p) => p[1] > 0.25);
  if (elevatedPiece) {
    buildElevatedDeck(r, pts, fr, hw, ped, yOff, at, mats, batch, col, inst, posts);
    return;
  }

  // Ground roads: raised footpaths / medians with kerbs.
  for (const side of [1, -1] as const) {
    const w = side === 1 ? r.walkL : r.walkR;
    if (w <= 0 || ped) continue;
    const median = r.oneway && side === -1;
    const m = batch(median ? mats.median : mats.sidewalk);
    const k = batch(mats.kerb);
    // Narrow (or end) the strip where a roughly parallel carriageway crowds it — merges, slip roads.
    const ws = pts.map((p, i) => Math.min(w, sideRoom(p[0], p[1], p[2], fr[i].n[0] * side, fr[i].n[1] * side, hw, r.id)));
    for (let i = 0; i < pts.length - 1; i++) {
      if (ws[i] < 0.3 && ws[i + 1] < 0.3) continue;
      const i0 = at(i, side * hw, KERB - yOff), i1 = at(i + 1, side * hw, KERB - yOff);
      const o0 = at(i, side * (hw + ws[i]), KERB - yOff), o1 = at(i + 1, side * (hw + ws[i + 1]), KERB - yOff);
      const g0 = at(i, side * hw, 0.0), g1 = at(i + 1, side * hw, 0.0);
      const uv = (p: V3): [number, number] => [p[0] / 3, -p[2] / 3];
      if (side === 1) { m.quad(o0, i0, i1, o1, uv(o0), uv(i0), uv(i1), uv(o1)); col.quad(o0, i0, i1, o1); }
      else { m.quad(i0, o0, o1, i1, uv(i0), uv(o0), uv(o1), uv(i1)); col.quad(i0, o0, o1, i1); }
      k.quad(g0, g1, i1, i0, [0, 0], [1, 0], [1, 1], [0, 1]);
      col.quad(g0, g1, i1, i0);
      col.quad(g1, g0, i0, i1);
    }
  }

  // Street furniture placed along the road at fixed spacing (phase from the way's global distance).
  const total = fr[fr.length - 1].along;
  const place = (spacing: number, phase: number, fn: (x: number, z: number, yaw: number, s: number) => void) => {
    const first = (spacing - (((r.d0 + phase) % spacing) + spacing) % spacing) % spacing;
    for (let s = first; s < total; s += spacing) {
      let i = 0;
      while (i < fr.length - 2 && fr[i + 1].along < s) i++;
      const seg = fr[i + 1].along - fr[i].along || 1;
      const k = (s - fr[i].along) / seg;
      const x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, z = pts[i][2] + (pts[i + 1][2] - pts[i][2]) * k;
      const yaw = Math.atan2(pts[i + 1][0] - pts[i][0], -(pts[i + 1][2] - pts[i][2]));
      fn(x, z, yaw, r.d0 + s);
    }
  };
  if (POLE_ROADS.has(r.kind) && !r.oneway) {
    place(32, 0, (x, z, yaw, s) => {
      const nx = Math.cos(yaw), nz = Math.sin(yaw); // right-hand normal of the heading
      const off = hw + Math.max(0.6, r.walkL * 0.8);
      const px = x - nx * off, pz = z - nz * off; // left side (kerbside)
      if (underDeck(px, pz, 9.5)) return; // a flyover passes above: no pole poking through its deck
      inst.add(hash01(Math.floor(s), r.id % 1000) < 0.12 ? 'poleTransformer' : 'pole', px, 0, pz, -yaw);
      posts.push([px, pz, 0.17, 9]);
      wirePoles.push({ x: px, z: pz, road: r.id, s });
    });
  }
  if (LAMP_ROADS.has(r.kind)) {
    place(38, 11, (x, z, yaw) => {
      const nx = Math.cos(yaw), nz = Math.sin(yaw);
      // On the median of a dual carriageway, else on the left footpath, arm reaching over the road.
      const onMedian = r.oneway && r.walkR > 0;
      const off = onMedian ? -(hw + r.walkR / 2) : hw + Math.max(0.5, r.walkL * 0.5);
      const px = x - nx * off, pz = z - nz * off;
      // Arm reaches over the carriageway: to the right from the kerbside, to the left from the median.
      const armYaw = onMedian ? yaw - Math.PI / 2 : yaw + Math.PI / 2;
      if (underDeck(px, pz, 9.5)) return;
      inst.add('lamp', px, 0, pz, -armYaw);
      posts.push([px, pz, 0.13, 9]);
    });
  }
}

type WirePole = { x: number; z: number; road: number; s: number };

/** Ground motor-road segments of the tile being built: [ax, az, bx, bz, y, halfWidth, id, dirX, dirZ]. */
let motorSegs: number[][] = [];
function motorIndex(t: TileData) {
  const out: number[][] = [];
  for (const r of t.roads) {
    if (PED.has(r.kind) || r.tunnel) continue;
    for (let k = 3; k < r.pts.length; k += 3) {
      const ax = r.pts[k - 3], az = r.pts[k - 1], bx = r.pts[k], bz = r.pts[k + 2];
      const L = Math.hypot(bx - ax, bz - az) || 1;
      out.push([ax, az, bx, bz, (r.pts[k - 2] + r.pts[k + 1]) / 2, r.width / 2, r.id, (bx - ax) / L, (bz - az) / L]);
    }
  }
  return out;
}
/** Free width beside a road at (x, z) toward normal (nx, nz) before a parallel carriageway's edge (Infinity if none). */
function sideRoom(x: number, y: number, z: number, nx: number, nz: number, hw: number, selfId: number) {
  let room = Infinity;
  const dirX = -nz, dirZ = nx; // along-road direction (either sense)
  for (const [ax, az, bx, bz, sy, ohw, id, dx, dz] of motorSegs) {
    if (id === selfId || Math.abs(sy - y) > 1.5) continue;
    if (Math.abs(dx * dirX + dz * dirZ) < 0.8) continue; // only near-parallel roads (crossings are junctions' job)
    const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / L2));
    const qx = ax + ex * t - x, qz = az + ez * t - z;
    const side = qx * nx + qz * nz;
    if (side <= 0) continue; // other road is on the opposite side
    const d = Math.hypot(qx, qz);
    if (d > hw + ohw + 12) continue;
    room = Math.min(room, Math.max(0, d - hw - ohw));
  }
  return room;
}

/** Elevated deck segments of the tile being built (x0,z0,x1,z1,halfWidth,minDeckY), for "is a flyover above here?". */
let overheadDecks: number[][] = [];
function deckIndex(t: TileData) {
  const out: number[][] = [];
  for (const r of t.roads) {
    if (!r.elevated) continue;
    for (let k = 3; k < r.pts.length; k += 3) {
      const y = Math.min(r.pts[k - 2], r.pts[k + 1]);
      if (y > 2.5) out.push([r.pts[k - 3], r.pts[k - 1], r.pts[k], r.pts[k + 2], r.width / 2 + 1.2, y]);
    }
  }
  return out;
}
/** True if a deck lower than `h` (+ girder) passes over (x, z). */
function underDeck(x: number, z: number, h: number) {
  for (const [ax, az, bx, bz, hw, y] of overheadDecks) {
    if (y - 2.6 > h) continue; // deck (minus girder) is higher than the object
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
    if (Math.hypot(x - ax - dx * t, z - az - dz * t) < hw) return true;
  }
  return false;
}
type Frames = ReturnType<typeof polylineFrames>;

/**
 * Flyover / expressway deck as a real cross-section extruded along the road (Dhaka Elevated Expressway style):
 * New-Jersey barrier with delineators, cantilevered fascia with drip groove and grime, darker box girder
 * underneath, hammerhead piers (portal frames on wide decks), steel expansion joints over piers and lamp posts
 * on the barrier. Low ramp sections become solid retaining walls down to the ground. All UVs are in metres.
 */
function buildElevatedDeck(r: Road, pts: V3[], fr: Frames, hw: number, ped: boolean, yOff: number,
  at: (i: number, off: number, dy?: number) => V3, mats: CityMaterials, batch: (m: THREE.Material) => Batch,
  col: ColliderSink, inst: Instances, posts: BuiltTile['posts']) {
  const W = r.width;
  const depth = ped ? 0.7 : THREE.MathUtils.clamp(1.4 + W * 0.04, 1.6, 2.4); // girder depth below road surface
  const gw = ped ? hw * 0.6 : Math.max(1.6, hw * 0.45); // half-width of girder bottom
  const webTop = ped ? hw * 0.7 : Math.max(gw + 0.4, hw * 0.72);
  const barH = ped ? 1.1 : 1.05;
  const outer = hw + (ped ? 0.15 : 0.52);
  // Profile, from road edge outward/down to the centre line underneath: [offset, height above road surface, material, vScale].
  type PP = [number, number];
  const barrier: PP[] = ped
    ? [[hw, 0], [hw, barH], [outer, barH]]
    : [[hw, 0], [hw + 0.05, 0.08], [hw + 0.2, 0.33], [hw + 0.3, barH], [outer, barH]];
  const fasciaBottom = ped ? -0.45 : -0.42;
  const under: PP[] = [[outer, fasciaBottom], [outer - 0.2, fasciaBottom - 0.05], [webTop, fasciaBottom - 0.15], [gw, -depth], [0, -depth]];
  const B = batch(mats.barrier), F = batch(mats.deckFascia), S = batch(mats.soffit);
  const u = (i: number) => (r.d0 + fr[i].along);
  const ground = (i: number) => -(pts[i][1] + yOff); // dy that reaches y = 0

  for (let i = 0; i < pts.length - 1; i++) {
    const u0 = u(i), u1 = u(i + 1);
    const low = Math.min(pts[i][1], pts[i + 1][1]) - depth < 1.2; // ramp: wall down to the ground instead of girder
    for (const side of [1, -1]) {
      const strip = (mat: Batch, p: PP[], us: number, v: (k: number, acc: number) => number) => {
        let acc = 0;
        for (let k = 1; k < p.length; k++) {
          const [oa, ya] = p[k - 1], [ob, yb] = p[k];
          const len = Math.hypot(ob - oa, yb - ya);
          const va = v(k - 1, acc), vb = v(k, acc + len);
          acc += len;
          const a0 = at(i, side * oa, ya), a1 = at(i + 1, side * oa, ya), b0 = at(i, side * ob, yb), b1 = at(i + 1, side * ob, yb);
          mat.quad(a0, a1, b1, b0, [u0 / us, va], [u1 / us, va], [u1 / us, vb], [u0 / us, vb]);
        }
      };
      strip(B, barrier, 6, (_k, acc) => acc / 1.4);
      if (low) {
        // Retaining wall: fascia band on top, then plain concrete to the ground.
        const t0 = at(i, side * outer, barH), t1 = at(i + 1, side * outer, barH);
        const m0 = at(i, side * outer, fasciaBottom), m1 = at(i + 1, side * outer, fasciaBottom);
        const g0 = at(i, side * outer, ground(i)), g1 = at(i + 1, side * outer, ground(i + 1));
        F.quad(t0, t1, m1, m0, [u0 / 8, 1], [u1 / 8, 1], [u1 / 8, 0], [u0 / 8, 0]);
        batch(mats.pillar).quad(m0, m1, g1, g0, [u0 / 4, 0], [u1 / 4, 0], [u1 / 4, -m1[1] / 4], [u0 / 4, -m0[1] / 4]);
        col.quad(m0, m1, g1, g0);
      } else {
        const t0 = at(i, side * outer, barH), t1 = at(i + 1, side * outer, barH);
        const m0 = at(i, side * outer, fasciaBottom), m1 = at(i + 1, side * outer, fasciaBottom);
        F.quad(t0, t1, m1, m0, [u0 / 8, 1], [u1 / 8, 1], [u1 / 8, 0], [u0 / 8, 0]);
        strip(S, under, 4, (_k, acc) => acc / 4);
      }
      // Barrier inner face is the wall the bus hits.
      const c0 = at(i, side * (hw + 0.12)), c1 = at(i + 1, side * (hw + 0.12));
      col.quad(c0, c1, at(i + 1, side * (hw + 0.12), barH), at(i, side * (hw + 0.12), barH));
    }
  }
  if (ped) return;

  // Stations along the deck at fixed global spacing (tiles agree on phase).
  const total = fr[fr.length - 1].along;
  const along = (spacing: number, phase: number, fn: (x: number, y: number, z: number, yaw: number, nx: number, nz: number, s: number) => void) => {
    const first = (spacing - (((r.d0 + phase) % spacing) + spacing) % spacing) % spacing;
    for (let s = first; s < total; s += spacing) {
      let i = 0;
      while (i < fr.length - 2 && fr[i + 1].along < s) i++;
      const seg = fr[i + 1].along - fr[i].along || 1;
      const k = (s - fr[i].along) / seg;
      const x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k, z = pts[i][2] + (pts[i + 1][2] - pts[i][2]) * k;
      fn(x, y, z, Math.atan2(pts[i + 1][0] - pts[i][0], -(pts[i + 1][2] - pts[i][2])), fr[i].n[0], fr[i].n[1], r.d0 + s);
    }
  };
  // Piers (hammerhead; portal with two columns on wide decks) + expansion joint above each.
  const J = batch(mats.joint);
  along(30, 0, (x, y, z, yaw, nx, nz) => {
    const capY = y - depth - 0.7; // pierCap geometry spans −0.9…+0.7 around its origin
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -yaw, 0));
    // Expansion joint: dark steel strip across the carriageway.
    const tx = -nz, tz = nx; // along-road direction
    const jy = y + yOff + 0.004, jw = 0.18;
    J.quad([x + nx * hw - tx * jw, jy, z + nz * hw - tz * jw], [x - nx * hw - tx * jw, jy, z - nz * hw - tz * jw],
      [x - nx * hw + tx * jw, jy, z - nz * hw + tz * jw], [x + nx * hw + tx * jw, jy, z + nz * hw + tz * jw], [0, 0], [1, 0], [1, 1], [0, 1]);
    if (capY - 0.9 < 1.5) return; // ramp sits on its retaining walls
    const portal = W > 15;
    const capW = portal ? 2 * hw + 0.6 : 2 * webTop + 0.8;
    inst.addMatrix('pierCap', new THREE.Matrix4().compose(new THREE.Vector3(x, capY, z), q, new THREE.Vector3(capW / 9.4, 1, 1)));
    const cs = THREE.MathUtils.clamp(W / 12, 0.75, 1.15);
    for (const o of portal ? [-hw * 0.55, hw * 0.55] : [0]) {
      const px = x + nx * o, pz = z + nz * o;
      inst.addMatrix('pierColumn', new THREE.Matrix4().compose(new THREE.Vector3(px, 0, pz), q, new THREE.Vector3(cs, capY - 0.9, cs)));
      posts.push([px, pz, 1.2 * cs, capY]);
    }
  });
  // Lamp posts standing on the barrier, arm over the carriageway; both sides on two-way decks (staggered).
  along(36, 9, (x, y, z, yaw, _nx, _nz, s) => {
    const left = r.oneway || Math.floor(s / 36) % 2 === 0;
    const rx = Math.cos(yaw), rz = Math.sin(yaw); // right-hand normal (same convention as ground lamps)
    const off = hw + 0.35;
    const px = left ? x - rx * off : x + rx * off, pz = left ? z - rz * off : z + rz * off;
    const armYaw = left ? yaw + Math.PI / 2 : yaw - Math.PI / 2; // arm reaches over the carriageway
    inst.add('lamp', px, y + yOff + barH, pz, -armYaw, 0.85);
  });
}


function buildWires(t: TileData, group: THREE.Group, mats: CityMaterials, poles: WirePole[]) {
  if (poles.length < 2) return;
  const byRoad = new Map<number, typeof poles>();
  for (const p of poles) { let l = byRoad.get(p.road); if (!l) byRoad.set(p.road, (l = [])); l.push(p); }
  const pts: number[] = [];
  const span = (a: { x: number; z: number }, b: { x: number; z: number }, h: number, sag: number, off: number) => {
    const N = 8;
    for (let k = 0; k < N; k++) {
      for (const kk of [k, k + 1]) {
        const u = kk / N;
        pts.push(a.x + (b.x - a.x) * u + off, h - sag * 4 * u * (1 - u), a.z + (b.z - a.z) * u + off);
      }
    }
  };
  for (const list of byRoad.values()) {
    list.sort((p, q) => p.s - q.s);
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      if (Math.hypot(a.x - b.x, a.z - b.z) > 45) continue;
      const tangle = hash01(Math.floor(a.s), t.i * 31 + t.j);
      span(a, b, 8.2, 0.6, 0);
      span(a, b, 8.2, 0.75, 0.25);
      span(a, b, 7.6, 0.9, -0.2);
      if (tangle > 0.4) span(a, b, 7.2, 1.3 + tangle, 0.1);
      if (tangle > 0.75) span(a, b, 6.8, 1.8, -0.15);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  group.add(new THREE.LineSegments(g, mats.wire));
}

function facadeFor(b: Building, mats: CityMaterials): THREE.MeshStandardMaterial {
  if (b.kind === 'hut' || b.kind === 'garage' || b.kind === 'roof') return mats.tin;
  if (b.kind === 'religious') return mats.special.religious;
  if (b.kind === 'education') return mats.special.education;
  if (b.kind === 'government') return mats.special.government;
  if (b.kind === 'hospital') return mats.special.hospital;
  if (b.kind === 'industrial') return mats.special.industrial;
  return mats.facades[Math.floor(hash01(b.id, 7) * mats.facades.length)];
}

function buildBuilding(bd: Building, mats: CityMaterials, batch: (m: THREE.Material) => Batch, col: ColliderSink, inst: Instances) {
  const top = bd.height, base = bd.minHeight;
  if (top - base < 0.5) return;
  const facade = facadeFor(bd, mats);
  const shopKinds = bd.kind === 'generic' || bd.kind === 'residential' || bd.kind === 'retail' || bd.kind === 'office';
  const shops = shopKinds && base < 0.5 && bd.levels >= 2 ? mats.shopfronts[Math.floor(hash01(bd.id, 11) * mats.shopfronts.length)] : null;
  const groundTop = shops ? Math.min(3.6, top) : base;
  const rings = [bd.outer, ...(bd.holes ?? [])];
  for (const ring of rings) {
    const n = ring.length / 2;
    let s = 0;
    for (let k = 0; k < n; k++) {
      const ax = ring[k * 2], az = ring[k * 2 + 1], bx = ring[((k + 1) % n) * 2], bz = ring[((k + 1) % n) * 2 + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      const u0 = s / 12, u1 = (s + len) / 12;
      s += len;
      if (shops) {
        batch(shops).quad([ax, base, az], [bx, base, bz], [bx, groundTop, bz], [ax, groundTop, az], [s / 14 - len / 14, 0], [s / 14, 0], [s / 14, 1], [s / 14 - len / 14, 1]);
      }
      if (top > groundTop) {
        batch(facade).quad([ax, groundTop, az], [bx, groundTop, bz], [bx, top, bz], [ax, top, az], [u0, groundTop / 25.6], [u1, groundTop / 25.6], [u1, top / 25.6], [u0, top / 25.6]);
      }
      if (base < 2) {
        const h = Math.min(top, 6);
        col.quad([ax, base, az], [bx, base, bz], [bx, h, bz], [ax, h, az]);
      }
    }
  }
  // Roof.
  const roofMat = bd.kind === 'hut' || bd.kind === 'roof' || bd.kind === 'garage' ? mats.tin : mats.roof;
  const rb = batch(roofMat);
  for (const [p, q, r] of triangulate(bd.outer, bd.holes)) {
    rb.tri([p[0], top, p[1]], [q[0], top, q[1]], [r[0], top, r[1]], [p[0] / 4, -p[1] / 4], [q[0] / 4, -q[1] / 4], [r[0] / 4, -r[1] / 4]);
  }
  if (base > 2) {
    for (const [p, q, r] of triangulate(bd.outer, bd.holes)) rb.tri([p[0], base, p[1]], [r[0], base, r[1]], [q[0], base, q[1]], [0, 0], [0, 0], [0, 0]);
  }
  // Rooftop life: water tanks and stair rooms on multi-storey buildings.
  if (bd.levels >= 3 && bd.kind !== 'religious') {
    let cx = 0, cz = 0;
    const n = bd.outer.length / 2;
    for (let k = 0; k < n; k++) { cx += bd.outer[k * 2]; cz += bd.outer[k * 2 + 1]; }
    cx /= n; cz /= n;
    if (hash01(bd.id, 21) < 0.75) inst.add('tank', cx + (hash01(bd.id, 22) - 0.5) * 3, top, cz + (hash01(bd.id, 23) - 0.5) * 3);
    if (hash01(bd.id, 24) < 0.45) inst.add('stairRoom', cx - 1.5, top, cz + 1, hash01(bd.id, 25) * 6);
  }
  if (bd.kind === 'religious' && (/মসজিদ|mosque|masjid/i.test(`${bd.name ?? ''}${bd.nameBn ?? ''}`) || hash01(bd.id, 26) < 0.5)) {
    inst.add('minaret', bd.outer[0], 0, bd.outer[1]);
  }
}

function buildLine(l: LineFeature, mats: CityMaterials, batch: (m: THREE.Material) => Batch, col: ColliderSink, group: THREE.Group, inst: Instances, posts: BuiltTile['posts']) {
  const pts = pairs3(l.pts);
  if (pts.length < 2) return;
  const fr = polylineFrames(pts);
  const ribbon = (m: THREE.Material, hw: number, y: number) => {
    const b = batch(m);
    for (let i = 0; i < pts.length - 1; i++) {
      const p = (k: number, o: number): V3 => [pts[k][0] + fr[k].n[0] * o * fr[k].miter, pts[k][1] + y, pts[k][2] + fr[k].n[1] * o * fr[k].miter];
      b.quad(p(i, hw), p(i, -hw), p(i + 1, -hw), p(i + 1, hw), [0, fr[i].along / 4], [1, fr[i].along / 4], [1, fr[i + 1].along / 4], [0, fr[i + 1].along / 4]);
    }
  };
  const wall = (m: THREE.Material, h: number, collide: boolean) => {
    const b = batch(m);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], c = pts[i + 1];
      const quad: [V3, V3, V3, V3] = [[a[0], a[1], a[2]], [c[0], c[1], c[2]], [c[0], c[1] + h, c[2]], [a[0], a[1] + h, a[2]]];
      b.quad(...quad, [fr[i].along / 3, 0], [fr[i + 1].along / 3, 0], [fr[i + 1].along / 3, h / 3], [fr[i].along / 3, h / 3]);
      if (collide) { col.quad(...quad); col.quad(quad[1], quad[0], quad[3], quad[2]); }
    }
  };
  switch (l.kind) {
    case 'rail': case 'tram': {
      if (pts.some((p) => p[1] > 1.5)) { buildViaduct(l, pts, fr, mats, batch, group, inst, posts); break; }
      ribbon(mats.track, (l.width ?? 3.2) / 2, Y_FOOT);
      break;
    }
    case 'canal': case 'river': case 'stream': case 'drain':
      ribbon(mats.water, (l.width ?? 3) / 2, Y_WATER);
      break;
    case 'tree_row': {
      // A tree every ~9 m along the row.
      for (let i = 0; i < pts.length - 1; i++) {
        const len = fr[i + 1].along - fr[i].along;
        for (let s = (9 - (fr[i].along % 9)) % 9; s < len; s += 9) {
          const k = s / (len || 1);
          const x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, z = pts[i][2] + (pts[i + 1][2] - pts[i][2]) * k;
          inst.add('tree', x, 0, z, hash01(l.id + i, Math.floor(s)) * 6, 0.75 + hash01(l.id, Math.floor(s)) * 0.5);
          posts.push([x, z, 0.3, 4]);
        }
      }
      break;
    }
    case 'wall': wall(mats.wall, l.height ?? 2.4, true); break;
    case 'fence': wall(mats.fence, l.height ?? 1.6, true); break;
    case 'hedge': wall(mats.hedge, l.height ?? 1.4, true); break;
    case 'power': {
      const h = l.height ?? 9;
      const arr: number[] = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], c = pts[i + 1];
        for (let k = 0; k < 8; k++) {
          for (const kk of [k, k + 1]) {
            const u = kk / 8;
            arr.push(a[0] + (c[0] - a[0]) * u, h - 1.2 * 4 * u * (1 - u), a[2] + (c[2] - a[2]) * u);
          }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      group.add(new THREE.LineSegments(g, mats.wire));
      break;
    }
    default: break;
  }
}

/**
 * Dhaka Metro (MRT-6) style viaduct for one track: U-shaped concrete girder, outer noise-barrier parapet,
 * ballastless track, OCS masts with catenary, round piers with hammerhead caps (one pier per track pair).
 */
function buildViaduct(l: LineFeature, pts: V3[], fr: ReturnType<typeof polylineFrames>, mats: CityMaterials,
  batch: (m: THREE.Material) => Batch, group: THREE.Group, inst: Instances, posts: BuiltTile['posts']) {
  const twin = l.twin ?? 0;
  const single = !twin && l.metro; // one OSM way for both tracks
  const OUT = single ? 4.7 : 2.95; // centre → outer girder edge
  const IN = single ? 4.7 : 2.2; // centre → inner edge (meets the twin track's deck)
  const DEPTH = 2.2, PARA = 1.35;
  const P = (i: number, off: number, dy: number): V3 => [pts[i][0] + fr[i].n[0] * off * fr[i].miter, pts[i][1] + dy, pts[i][2] + fr[i].n[1] * off * fr[i].miter];
  const top = batch(mats.concrete), body = batch(mats.concreteDark), fascia = batch(mats.fascia), track = batch(mats.track);
  // Signed offsets for left (+) / right (−) edges.
  const leftEdge = twin === 1 ? IN : OUT, rightEdge = twin === -1 ? IN : OUT;
  for (let i = 0; i < pts.length - 1; i++) {
    const v0 = fr[i].along / 4, v1 = fr[i + 1].along / 4;
    // Deck top (walkway concrete) and track bed.
    top.quad(P(i, leftEdge, -0.1), P(i, -rightEdge, -0.1), P(i + 1, -rightEdge, -0.1), P(i + 1, leftEdge, -0.1), [0, v0], [1, v0], [1, v1], [0, v1]);
    const tracks = single ? [2.1, -2.1] : [0];
    for (const c of tracks) {
      track.quad(P(i, c + 1.3, -0.02), P(i, c - 1.3, -0.02), P(i + 1, c - 1.3, -0.02), P(i + 1, c + 1.3, -0.02), [0, fr[i].along / 6], [1, fr[i].along / 6], [1, fr[i + 1].along / 6], [0, fr[i + 1].along / 6]);
    }
    // Girder underside and sloped outer faces; parapets only on outer edges.
    for (const side of [1, -1] as const) {
      const edge = side === 1 ? leftEdge : rightEdge;
      const outer = side === 1 ? twin !== 1 : twin !== -1;
      if (!outer) continue;
      const e = side * edge, b = side * (edge - 0.7);
      body.quad(P(i, e, -0.1), P(i + 1, e, -0.1), P(i + 1, b, -DEPTH), P(i, b, -DEPTH), [0, 0], [1, 0], [1, 1], [0, 1]);
      fascia.quad(P(i, e, -0.1), P(i + 1, e, -0.1), P(i + 1, e, PARA), P(i, e, PARA), [v0 / 4, 0], [v1 / 4, 0], [v1 / 4, 1], [v0 / 4, 1]);
      const ei = side * (edge - 0.25);
      fascia.quad(P(i, ei, -0.1), P(i + 1, ei, -0.1), P(i + 1, ei, PARA), P(i, ei, PARA), [v0 / 4, 0], [v1 / 4, 0], [v1 / 4, 1], [v0 / 4, 1]);
      top.quad(P(i, e, PARA), P(i + 1, e, PARA), P(i + 1, ei, PARA), P(i, ei, PARA), [0, 0], [1, 0], [1, 1], [0, 1]);
    }
    const bl = twin === 1 ? IN : leftEdge - 0.7, br = twin === -1 ? IN : rightEdge - 0.7;
    body.quad(P(i, bl, -DEPTH), P(i + 1, bl, -DEPTH), P(i + 1, -br, -DEPTH), P(i, -br, -DEPTH), [0, 0], [1, 0], [1, 1], [0, 1]);
  }
  // Piers + OCS masts at fixed spacing (phase from global position so tiles agree).
  const total = fr[fr.length - 1].along;
  const at = (s: number) => {
    let i = 0;
    while (i < fr.length - 2 && fr[i + 1].along < s) i++;
    const k = (s - fr[i].along) / (fr[i + 1].along - fr[i].along || 1);
    const x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k, z = pts[i][2] + (pts[i + 1][2] - pts[i][2]) * k;
    return { x, y, z, n: fr[i].n, yaw: Math.atan2(pts[i + 1][0] - pts[i][0], -(pts[i + 1][2] - pts[i][2])) };
  };
  const phase = (spacing: number) => {
    const p0 = pts[0];
    const g = Math.abs(Math.floor(p0[0] * 7 + p0[2] * 13)) % spacing;
    return (spacing - g) % spacing;
  };
  if (twin !== 1) {
    // Only one track of a pair carries the pier, shifted to the pair's centre.
    const shift = twin === -1 ? -2.0 : 0;
    for (let s = phase(32); s < total; s += 32) {
      const a = at(s);
      if (a.y < 4) continue;
      const px = a.x + a.n[0] * shift, pz = a.z + a.n[1] * shift;
      const capY = a.y - DEPTH - 0.5;
      inst.addMatrix('pierColumn', new THREE.Matrix4().compose(new THREE.Vector3(px, 0, pz), new THREE.Quaternion(), new THREE.Vector3(1, capY - 0.9, 1)));
      inst.add('pierCap', px, capY, pz, -a.yaw);
      posts.push([px, pz, 1.25, capY]);
    }
  }
  const wires: number[] = [];
  for (let s = phase(48); s < total; s += 48) {
    const a = at(s);
    const outerSide = twin === 1 ? -1 : 1;
    const edge = (outerSide === 1 ? leftEdge : rightEdge) - 0.45;
    const mx = a.x + a.n[0] * edge * outerSide, mz = a.z + a.n[1] * edge * outerSide;
    // Mast arm (+x local) reaches back over the track.
    inst.add('ocsMast', mx, a.y - 0.1, mz, outerSide === 1 ? -a.yaw : -a.yaw + Math.PI);
  }
  for (let i = 0; i < pts.length - 1; i++) {
    for (const h of [5.05, 5.85]) wires.push(pts[i][0], pts[i][1] + h, pts[i][2], pts[i + 1][0], pts[i + 1][1] + h, pts[i + 1][2]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
  group.add(new THREE.LineSegments(g, mats.wire));
}

/** Elevated metro station: clad concourse box on columns, name boards on both long sides. */
function buildStation(bd: Building, mats: CityMaterials, batch: (m: THREE.Material) => Batch, inst: Instances, posts: BuiltTile['posts'], signs: SignAtlas) {
  const base = bd.minHeight, top = bd.height;
  const wall = batch(mats.station);
  const n = bd.outer.length / 2;
  let s = 0;
  for (let k = 0; k < n; k++) {
    const ax = bd.outer[k * 2], az = bd.outer[k * 2 + 1], bx = bd.outer[((k + 1) % n) * 2], bz = bd.outer[((k + 1) % n) * 2 + 1];
    const len = Math.hypot(bx - ax, bz - az);
    wall.quad([ax, base, az], [bx, base, bz], [bx, top, bz], [ax, top, az], [s / 20, 0], [(s + len) / 20, 0], [(s + len) / 20, 1], [s / 20, 1]);
    s += len;
  }
  const roof = batch(mats.roof), under = batch(mats.concreteDark);
  for (const [p, q, r] of triangulate(bd.outer, bd.holes)) {
    roof.tri([p[0], top, p[1]], [q[0], top, q[1]], [r[0], top, r[1]], [0, 0], [0, 0], [0, 0]);
    under.tri([p[0], base, p[1]], [r[0], base, r[1]], [q[0], base, q[1]], [0, 0], [0, 0], [0, 0]);
  }
  // Principal axis of the footprint → column rows and sign placement.
  let cx = 0, cz = 0;
  for (let k = 0; k < n; k++) { cx += bd.outer[k * 2]; cz += bd.outer[k * 2 + 1]; }
  cx /= n; cz /= n;
  let sxx = 0, szz = 0, sxz = 0;
  for (let k = 0; k < n; k++) { const dx = bd.outer[k * 2] - cx, dz = bd.outer[k * 2 + 1] - cz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
  const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  const ux = Math.cos(ang), uz = Math.sin(ang), vx = -uz, vz = ux;
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let k = 0; k < n; k++) {
    const dx = bd.outer[k * 2] - cx, dz = bd.outer[k * 2 + 1] - cz;
    const u = dx * ux + dz * uz, v = dx * vx + dz * vz;
    minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v);
  }
  for (let u = minU + 6; u <= maxU - 6; u += 14) {
    for (const v of [minV + 2.5, maxV - 2.5]) {
      const x = cx + ux * u + vx * v, z = cz + uz * u + vz * v;
      inst.addMatrix('stationColumn', new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion(), new THREE.Vector3(1, base, 1)));
      posts.push([x, z, 0.6, base]);
    }
  }
  const name = bd.nameBn ?? bd.name;
  if (name) {
    for (const side of [1, -1]) {
      const v = side === 1 ? maxV + 0.5 : minV - 0.5;
      const x = cx + vx * v, z = cz + vz * v;
      const yaw = Math.atan2(vx * side, -vz * side); // board faces outward
      signs.add(name.split(';').pop()!.trim(), x, base + 7.2, z, yaw, bd.id, Math.min(16, (maxU - minU) * 0.6), 2.2, '#1f7a4a');
    }
  }
}

const SIGN_KINDS = new Set(['shop', 'food', 'bank', 'pharmacy', 'hospital', 'school', 'fuel', 'police', 'landmark', 'mosque', 'temple', 'church']);

function buildPoint(p: PointFeature, inst: Instances, posts: BuiltTile['posts'], signs: SignAtlas) {
  switch (p.kind) {
    case 'tree': inst.add('tree', p.x, 0, p.z, p.id % 6, 0.8 + hash01(p.id, 1) * 0.6); posts.push([p.x, p.z, 0.3, 4]); return;
    case 'street_lamp': inst.add('lamp', p.x, 0, p.z, -p.yaw); posts.push([p.x, p.z, 0.13, 9]); return;
    case 'power_pole': case 'power_tower': inst.add('pole', p.x, 0, p.z, -p.yaw); posts.push([p.x, p.z, 0.17, 9]); return;
    case 'traffic_signals': inst.add('signal', p.x, 0, p.z, -p.yaw); return;
    case 'bus_stop': {
      // Shelter set back from the road, open side facing it.
      const bx = p.x - Math.sin(p.yaw) * 1.2, bz = p.z + Math.cos(p.yaw) * 1.2;
      inst.add('shelter', bx, 0, bz, -p.yaw);
      if (p.nameBn || p.name) signs.add(p.nameBn ?? p.name!, bx, 2.9, bz, p.yaw, p.id);
      return;
    }
    default:
      if (SIGN_KINDS.has(p.kind) && (p.nameBn || p.name) && !signs.full) signs.add(p.nameBn ?? p.name!, p.x, 3.4, p.z, p.yaw, p.id);
  }
}
