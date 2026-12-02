import * as THREE from 'three';
import type { TileData } from '@deshi/map';
import type { GameWorld, MinimapPoint } from '../world/World';
import { pairs3, polylineFrames, triangulate, type V3 } from '../world/city/geom';
import { headingText } from './compass';

/**
 * GTA-style 3D minimap: a rounded rectangle with a tilted, heading-up camera over a stylised model of the
 * loaded map tiles — extruded buildings at real height, roads coloured by class, flyovers/metro at their
 * elevation with side walls, parks and water, glowing bus stops, the bus arrow and the trail driven.
 * Own small WebGL renderer (so CSS can round/clip it), redrawn at ~30 fps.
 */

const W = 320, H = 210;
const BG = new THREE.Color('#10151d');
const C = {
  ground: '#151b24', park: '#24452f', water: '#1d4470', pitch: '#2b5434',
  wall: '#3b4554', roofLo: '#5b6677', roofHi: '#a9b4c4',
  motor: '#ffcf5a', primary: '#f3f5f8', secondary: '#dfe3e9', minor: '#8d97a5', service: '#646d7a', foot: '#3d4552',
  deckSide: '#2a313c', metro: '#e4485f', rail: '#7d6f63',
};
const ROAD_COL: Record<string, string> = {
  motorway: C.motor, trunk: C.motor, primary: C.primary, secondary: C.secondary, tertiary: C.secondary,
  unclassified: C.minor, residential: C.minor, living_street: C.minor, service: C.service, track: C.service, other: C.minor,
  pedestrian: C.foot, footway: C.foot, path: C.foot, cycleway: C.foot, steps: C.foot,
};
const ROAD_LIFT: Record<string, number> = { motorway: 0.5, trunk: 0.5, primary: 0.45, secondary: 0.4, tertiary: 0.35 };

/** Accumulates triangles with per-vertex colour (one draw call per tile). */
class Geo {
  pos: number[] = [];
  col: number[] = [];
  private c = new THREE.Color();
  tri(a: V3, b: V3, c: V3, colour: string | THREE.Color) {
    const k = typeof colour === 'string' ? this.c.set(colour) : colour;
    // Keep every triangle facing up/out: callers pass CCW from above for flats.
    this.pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) this.col.push(k.r, k.g, k.b);
  }
  quad(a: V3, b: V3, c: V3, d: V3, colour: string | THREE.Color) { this.tri(a, b, c, colour); this.tri(a, c, d, colour); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    return g;
  }
}

function hash(n: number) { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); }

function buildTileMesh(t: TileData, mat: THREE.Material): THREE.Mesh {
  const g = new Geo();
  // Areas (only the ones that read on a map).
  for (const a of t.areas) {
    const col = a.kind === 'water' ? C.water : a.kind === 'park' || a.kind === 'grass' || a.kind === 'wood' || a.kind === 'cemetery' ? C.park : a.kind === 'pitch' ? C.pitch : null;
    if (!col) continue;
    const y = a.kind === 'water' ? 0.08 : 0.05;
    for (const [p, q, r] of triangulate(a.outer, a.holes)) g.tri([p[0], y, p[1]], [r[0], y, r[1]], [q[0], y, q[1]], col);
  }
  // Roads: ribbons, raised a little by class so big roads draw over small ones; decks get side walls.
  for (const r of t.roads) {
    const col = ROAD_COL[r.kind] ?? C.minor;
    const ped = col === C.foot;
    const pts = pairs3(r.pts);
    if (pts.length < 2) continue;
    const fr = polylineFrames(pts);
    const hw = Math.max(ped ? 0.9 : 2.2, r.width / 2 + (ped ? 0 : 0.6));
    const lift = (ped ? 0.15 : 0.25) + (ROAD_LIFT[r.kind] ?? 0);
    const at = (i: number, off: number, dy = 0): V3 => [pts[i][0] + fr[i].n[0] * off * fr[i].miter, pts[i][1] + lift + dy, pts[i][2] + fr[i].n[1] * off * fr[i].miter];
    for (let i = 0; i < pts.length - 1; i++) {
      const L0 = at(i, hw), R0 = at(i, -hw), L1 = at(i + 1, hw), R1 = at(i + 1, -hw);
      g.quad(L0, L1, R1, R0, col);
      if (r.elevated && Math.max(pts[i][1], pts[i + 1][1]) > 1.5) {
        for (const s of [hw, -hw]) {
          const a0 = at(i, s), a1 = at(i + 1, s);
          const b0: V3 = [a0[0], a0[1] - 1.6, a0[2]], b1: V3 = [a1[0], a1[1] - 1.6, a1[2]];
          if (s > 0) g.quad(b0, b1, a1, a0, C.deckSide); else g.quad(a0, a1, b1, b0, C.deckSide);
        }
      }
    }
  }
  for (const j of t.junctions) {
    const col = ROAD_COL[j.kind] ?? C.minor;
    if (col === C.foot || j.poly.length < 6) continue;
    const y = j.y + 0.3 + (ROAD_LIFT[j.kind] ?? 0);
    const n = j.poly.length / 2;
    for (let k = 0; k < n; k++) {
      const a: V3 = [j.poly[k * 2], y, j.poly[k * 2 + 1]], b: V3 = [j.poly[((k + 1) % n) * 2], y, j.poly[((k + 1) % n) * 2 + 1]];
      const ny = (a[2] - j.z) * (b[0] - j.x) - (a[0] - j.x) * (b[2] - j.z);
      if (ny >= 0) g.tri([j.x, y, j.z], a, b, col); else g.tri([j.x, y, j.z], b, a, col);
    }
  }
  // Rail / metro: coloured band at their height.
  for (const l of t.lines) {
    if (l.kind !== 'rail' && l.kind !== 'tram') continue;
    const pts = pairs3(l.pts);
    if (pts.length < 2) continue;
    const fr = polylineFrames(pts);
    const hw = l.metro ? 2.2 : 1.2, col = l.metro ? C.metro : C.rail;
    for (let i = 0; i < pts.length - 1; i++) {
      const y0 = (l.height ?? pts[i][1]) + 0.6, y1 = (l.height ?? pts[i + 1][1]) + 0.6;
      const p = (k: number, off: number, y: number): V3 => [pts[k][0] + fr[k].n[0] * off, y, pts[k][2] + fr[k].n[1] * off];
      g.quad(p(i, hw, y0), p(i + 1, hw, y1), p(i + 1, -hw, y1), p(i, -hw, y0), col);
    }
  }
  // Buildings: extruded footprints. Roof brightness rises with height (tall towers pop like GTA's map).
  const wall = new THREE.Color(C.wall), roofLo = new THREE.Color(C.roofLo), roofHi = new THREE.Color(C.roofHi), tmp = new THREE.Color();
  for (const b of t.buildings) {
    const h = Math.max(3, b.height);
    const shade = 0.9 + hash(b.id) * 0.2;
    const roof = tmp.copy(roofLo).lerp(roofHi, Math.min(1, h / 60)).multiplyScalar(shade).clone();
    const wcol = wall.clone().multiplyScalar(shade);
    for (const [p, q, r] of triangulate(b.outer, b.holes)) g.tri([p[0], h, p[1]], [r[0], h, r[1]], [q[0], h, q[1]], roof);
    const n = b.outer.length / 2;
    for (let k = 0; k < n; k++) {
      const x0 = b.outer[k * 2], z0 = b.outer[k * 2 + 1], x1 = b.outer[((k + 1) % n) * 2], z1 = b.outer[((k + 1) % n) * 2 + 1];
      g.quad([x0, 0, z0], [x1, 0, z1], [x1, h, z1], [x0, h, z0], wcol);
    }
  }
  const mesh = new THREE.Mesh(g.build(), mat);
  mesh.matrixAutoUpdate = false;
  return mesh;
}

export class Minimap3D {
  readonly el: HTMLDivElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, W / H, 5, 4000);
  private mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private tiles = new Map<string, THREE.Mesh>();
  private fallback: THREE.Mesh | null = null;
  private arrow: THREE.Group;
  private trailLine: THREE.Line;
  private stops: THREE.InstancedMesh;
  private headEl: HTMLDivElement;
  private northEl: HTMLDivElement;
  private zoom = 330;
  private syncTimer = 0;
  private frameAcc = 0;
  private world: GameWorld | null = null;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'minimap3d';
    const canvas = document.createElement('canvas');
    this.el.appendChild(canvas);
    this.headEl = document.createElement('div');
    this.headEl.className = 'mm-heading';
    this.northEl = document.createElement('div');
    this.northEl.className = 'mm-north';
    this.northEl.textContent = 'উ';
    this.el.append(this.headEl, this.northEl);
    parent.appendChild(this.el);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(W, H, false);
    this.scene.background = BG;
    this.scene.fog = new THREE.Fog(BG, 300, 700);
    this.scene.add(new THREE.HemisphereLight('#c6d4ea', '#1a1f28', 1.6));
    const sun = new THREE.DirectionalLight('#ffffff', 2.2);
    sun.position.set(-0.6, 1, 0.35);
    this.scene.add(sun);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: C.ground }));
    ground.renderOrder = -1;
    this.scene.add(ground);
    ground.name = 'ground';

    // Bus arrow: white outline + accent fill, drawn on top of everything, kept at constant screen size.
    const shape = new THREE.Shape();
    shape.moveTo(0, 1.2); shape.lineTo(0.85, -0.9); shape.lineTo(0, -0.45); shape.lineTo(-0.85, -0.9); shape.closePath(); // tip → −z (forward) after rotateX
    const mk = (s: number, col: string, y: number) => {
      const m = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2).scale(s, 1, s), new THREE.MeshBasicMaterial({ color: col, depthTest: false, transparent: true }));
      m.position.y = y; m.renderOrder = 10; return m;
    };
    this.arrow = new THREE.Group();
    this.arrow.add(mk(1.35, '#ffffff', 0), mk(1, '#ff2e63', 0.01));
    this.scene.add(this.arrow);

    this.trailLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#ff5c8a', transparent: true, opacity: 0.85, depthTest: false }));
    this.trailLine.renderOrder = 9;
    this.trailLine.frustumCulled = false;
    this.scene.add(this.trailLine);

    this.stops = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 0.6, 16), new THREE.MeshBasicMaterial({ color: '#19e6d9', depthTest: false, transparent: true }), 64);
    this.stops.renderOrder = 8;
    this.stops.count = 0;
    this.stops.frustumCulled = false;
    this.scene.add(this.stops);
  }

  setVisible(v: boolean) { this.el.classList.toggle('hidden', !v); }

  /** Called every frame by the game. */
  update(dt: number, world: GameWorld | null, trail: number[], x: number, y: number, z: number, yaw: number, speedKmh: number) {
    if (!world || this.el.classList.contains('hidden')) return;
    if (world !== this.world) { this.reset(); this.world = world; }
    // Throttle to ~30 fps.
    this.frameAcc += dt;
    if (this.frameAcc < 1 / 30) return;
    const fdt = this.frameAcc;
    this.frameAcc = 0;

    if ((this.syncTimer -= fdt) <= 0) { this.syncTimer = 0.5; this.sync(world, x, z); }

    // Zoom out with speed (smoothed): close in town, wider on the expressway.
    const target = speedKmh > 50 ? 560 : speedKmh > 25 ? 440 : 330;
    this.zoom += (target - this.zoom) * Math.min(1, fdt * 1.5);
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const pitch = THREE.MathUtils.degToRad(52);
    const back = Math.cos(pitch) * this.zoom, up = Math.sin(pitch) * this.zoom;
    const look = new THREE.Vector3(x + fx * this.zoom * 0.1, y, z + fz * this.zoom * 0.1); // bus a little below centre, more road ahead
    this.camera.position.set(look.x - fx * back, y + up, look.z - fz * back);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(look);
    (this.scene.fog as THREE.Fog).near = this.zoom * 1.25;
    (this.scene.fog as THREE.Fog).far = this.zoom * 2.6;

    const s = this.zoom / 48; // constant on-screen arrow size
    this.arrow.position.set(x, y + 2, z);
    this.arrow.rotation.y = yaw;
    this.arrow.scale.setScalar(s);
    this.stops.scale.set(1, 1, 1);

    // Trail (last ~1.5 km).
    const n = Math.min(trail.length / 2, 190);
    if (n >= 2) {
      const arr = new Float32Array(n * 3);
      const start = trail.length / 2 - n;
      for (let i = 0; i < n; i++) { arr[i * 3] = trail[(start + i) * 2]; arr[i * 3 + 1] = 1.2; arr[i * 3 + 2] = trail[(start + i) * 2 + 1]; }
      this.trailLine.geometry.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      this.trailLine.geometry.setDrawRange(0, n);
    }

    this.renderer.render(this.scene, this.camera);

    // North badge on the frame edge, in the direction north appears on screen.
    const north = new THREE.Vector3(x, y, z - 400).project(this.camera), me = new THREE.Vector3(x, y, z).project(this.camera);
    const ang = Math.atan2(north.x - me.x, (north.y - me.y) * (H / W));
    const cx = W / 2, cy = H / 2, ex = Math.sin(ang), ey = -Math.cos(ang);
    const t = Math.min((W / 2 - 14) / Math.abs(ex || 1e-6), (H / 2 - 14) / Math.abs(ey || 1e-6));
    this.northEl.style.transform = `translate(${cx + ex * t - 11}px, ${cy + ey * t - 11}px)`;
    this.headEl.textContent = headingText(yaw);
  }

  private reset() {
    for (const m of this.tiles.values()) { this.scene.remove(m); m.geometry.dispose(); }
    this.tiles.clear();
    if (this.fallback) { this.scene.remove(this.fallback); this.fallback.geometry.dispose(); this.fallback = null; }
  }

  /** Mirror the world's loaded tiles (build at most two new ones per sync to avoid hitches). */
  private sync(world: GameWorld, x: number, z: number) {
    if (world.minimapTiles) {
      const data = world.minimapTiles();
      const want = new Set(data.map((t) => t.id));
      for (const [id, m] of this.tiles) if (!want.has(id)) { this.scene.remove(m); m.geometry.dispose(); this.tiles.delete(id); }
      let built = 0;
      const missing = data.filter((t) => !this.tiles.has(t.id))
        .sort((a, b) => Math.hypot((a.i + 0.5) * 500 - x, (a.j + 0.5) * 500 - z) - Math.hypot((b.i + 0.5) * 500 - x, (b.j + 0.5) * 500 - z));
      for (const t of missing) {
        if (built++ >= 2) break;
        const m = buildTileMesh(t, this.mat);
        this.tiles.set(t.id, m);
        this.scene.add(m);
      }
    } else if (!this.fallback) {
      // Worlds without tile data (proving ground): road ribbons only.
      const fake: TileData = { format: 1, id: 'fb', i: 0, j: 0, roads: [], junctions: [], buildings: [], areas: [], lines: [], points: [] };
      for (const r of world.minimapRoads(x, z, 2000)) fake.roads.push({ id: 0, kind: r.kind as TileData['roads'][number]['kind'], pts: r.pts, d0: 0, width: r.width, lanes: 2, oneway: false, walkL: 0, walkR: 0, elevated: false, tunnel: false, link: false });
      this.fallback = buildTileMesh(fake, this.mat);
      this.scene.add(this.fallback);
    }
    // Bus stops near the bus.
    const pts: MinimapPoint[] = world.minimapPoints(x, z, this.zoom * 1.6);
    const m = new THREE.Matrix4(), s = this.zoom / 110;
    this.stops.count = Math.min(pts.length, 64);
    for (let i = 0; i < this.stops.count; i++) {
      m.compose(new THREE.Vector3(pts[i].x, 1.5, pts[i].z), new THREE.Quaternion(), new THREE.Vector3(s, 1, s));
      this.stops.setMatrixAt(i, m);
    }
    this.stops.instanceMatrix.needsUpdate = true;
  }
}
