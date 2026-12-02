import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { RegionManifest, RegionOverview, TileData } from '@deshi/map';
import type { GameWorld, MinimapPoint, MinimapRoad, Pose, RoadInfo, SpawnOption } from '../World';
import { CityMaterials } from './cityTextures';
import { BUMP, ROAD_Y, bumpQuat, buildTile, type BuiltTile } from './TileBuilder';

type R = typeof RAPIER_NS;

const LOAD_R = 760; // start loading tiles whose nearest point is within this distance
const UNLOAD_R = 1250;
const MAX_FETCH = 3;
const BUILD_BUDGET_MS = 6;

interface TileState {
  id: string;
  i: number;
  j: number;
  state: 'fetching' | 'queued' | 'building' | 'ready' | 'failed';
  data?: TileData;
  gen?: Generator<void, BuiltTile>;
  built?: BuiltTile;
  colliders: RAPIER_NS.Collider[];
  wanted: boolean;
  inflight?: boolean;
}

const MOTOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'track', 'other']);

/** A real-map region (OSM tiles) streamed around the player. */
export class CityWorld implements GameWorld {
  readonly id: string;
  readonly nameBn: string;
  readonly spawns: SpawnOption[];
  readonly fog: [number, number] = [220, 760];
  private root = new THREE.Group();
  private mats = new CityMaterials();
  private tiles = new Map<string, TileState>();
  private fetching = 0;
  private ground: RAPIER_NS.Collider;
  private focus = { x: 0, z: 0 };
  private scanTimer = 0;
  private disposed = false;

  private constructor(private R: R, private world: RAPIER_NS.World, scene: THREE.Scene, private base: string, readonly manifest: RegionManifest) {
    this.id = manifest.region;
    this.nameBn = manifest.nameBn;
    this.spawns = manifest.spawns.map((s) => ({ id: s.id, nameBn: s.nameBn }));
    this.root.name = `region ${manifest.region}`;
    scene.add(this.root);
    // One flat ground slab under the whole region (Dhaka is flat); tiles add kerbs, decks, walls.
    const [x0, z0, x1, z1] = manifest.bounds;
    const m = 1500;
    this.ground = world.createCollider(
      R.ColliderDesc.cuboid((x1 - x0) / 2 + m, 1, (z1 - z0) / 2 + m).setTranslation((x0 + x1) / 2, ROAD_Y - 1, (z0 + z1) / 2).setFriction(1),
    );
  }

  static async load(R: R, world: RAPIER_NS.World, scene: THREE.Scene, region: string): Promise<CityWorld | null> {
    const base = `${import.meta.env.BASE_URL}maps/${region}/`;
    try {
      const res = await fetch(base + 'manifest.json');
      if (!res.ok) return null;
      return new CityWorld(R, world, scene, base, (await res.json()) as RegionManifest);
    } catch {
      return null;
    }
  }

  spawn(id?: string): Pose {
    const s = this.manifest.spawns.find((p) => p.id === id) ?? this.manifest.spawns[0];
    if (!s) return { x: 0, y: 1.5, z: 0, yaw: 0 };
    return { x: s.x, y: 1.5, z: s.z, yaw: s.heading };
  }

  async prepare(x: number, z: number, onProgress?: (f: number) => void) {
    this.focus = { x, z };
    this.scan();
    const near = () => [...this.tiles.values()].filter((t) => t.wanted && this.tileDist(t, x, z) < 300);
    for (;;) {
      const list = near();
      const done = list.filter((t) => t.state === 'ready' || t.state === 'failed').length;
      onProgress?.(list.length ? done / list.length : 1);
      if (done === list.length) break; // also when no tile exists near (x, z) — outside the region
      this.pump(40);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  update(dt: number, x: number, _y: number, z: number) {
    this.focus = { x, z };
    if ((this.scanTimer -= dt) <= 0) { this.scanTimer = 0.4; this.scan(); }
    this.pump(BUILD_BUDGET_MS);
  }

  private tileDist(t: { i: number; j: number }, x: number, z: number) {
    const s = this.manifest.tileSize;
    const dx = Math.max(t.i * s - x, 0, x - (t.i + 1) * s);
    const dz = Math.max(t.j * s - z, 0, z - (t.j + 1) * s);
    return Math.hypot(dx, dz);
  }

  /** Decide which tiles should be loaded/unloaded around the focus point. */
  private scan() {
    const { x, z } = this.focus;
    for (const [id, info] of Object.entries(this.manifest.tiles)) {
      const d = this.tileDist(info, x, z);
      let t = this.tiles.get(id);
      if (d < LOAD_R && !t) {
        t = { id, i: info.i, j: info.j, state: 'fetching', colliders: [], wanted: true };
        this.tiles.set(id, t);
      }
      if (t) t.wanted = d < UNLOAD_R;
    }
    for (const t of this.tiles.values()) if (!t.wanted) this.unload(t);
    // Start fetches, nearest first.
    const waiting = [...this.tiles.values()].filter((t) => t.state === 'fetching' && !t.data && !t.inflight)
      .sort((a, b) => this.tileDist(a, x, z) - this.tileDist(b, x, z));
    for (const t of waiting) {
      if (this.fetching >= MAX_FETCH) break;
      this.fetchTile(t);
    }
  }

  private fetchTile(t: TileState) {
    t.inflight = true;
    this.fetching++;
    fetch(`${this.base}tiles/${t.id}.json`)
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((data: TileData) => {
        if (this.disposed || !this.tiles.has(t.id)) return;
        t.data = data;
        t.state = 'queued';
      })
      .catch((e) => { console.warn('tile failed', t.id, e); t.state = 'failed'; })
      .finally(() => { this.fetching--; t.inflight = false; if (!this.disposed) this.scan(); });
  }

  /** Advance tile building within a time budget (ms). */
  private pump(budget: number) {
    const start = performance.now();
    const { x, z } = this.focus;
    while (performance.now() - start < budget) {
      let cur = [...this.tiles.values()].find((t) => t.state === 'building');
      if (!cur) {
        const q = [...this.tiles.values()].filter((t) => t.state === 'queued').sort((a, b) => this.tileDist(a, x, z) - this.tileDist(b, x, z));
        cur = q[0];
        if (!cur) return;
        cur.state = 'building';
        cur.gen = buildTile(cur.data!, this.mats, this.manifest.tileSize);
      }
      const step = cur.gen!.next();
      if (step.done) this.finish(cur, step.value);
    }
  }

  private finish(t: TileState, built: BuiltTile) {
    t.built = built;
    t.gen = undefined;
    t.state = 'ready';
    this.root.add(built.group);
    const R = this.R;
    if (!built.collider.empty) {
      t.colliders.push(this.world.createCollider(
        R.ColliderDesc.trimesh(new Float32Array(built.collider.verts), new Uint32Array(built.collider.idx)).setFriction(0.9),
      ));
    }
    for (const b of built.bumps) {
      const q = bumpQuat(b.yaw);
      t.colliders.push(this.world.createCollider(
        R.ColliderDesc.cylinder(b.width / 2, BUMP.radius).setTranslation(b.x, ROAD_Y - BUMP.sink, b.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }).setFriction(1),
      ));
    }
    for (const [px, pz, r, h] of built.posts) {
      t.colliders.push(this.world.createCollider(R.ColliderDesc.cylinder(h / 2, r).setTranslation(px, h / 2, pz).setFriction(0.6)));
    }
  }

  private unload(t: TileState) {
    for (const c of t.colliders) this.world.removeCollider(c, false);
    t.colliders = [];
    if (t.built) disposeGroup(t.built.group);
    this.tiles.delete(t.id);
  }

  minimapTiles(): TileData[] {
    const out: TileData[] = [];
    for (const t of this.tiles.values()) if (t.data) out.push(t.data);
    return out;
  }

  private loadedRoads() {
    const out: TileData['roads'] = [];
    for (const t of this.tiles.values()) if (t.data) out.push(...t.data.roads);
    return out;
  }

  roadAt(x: number, y: number, z: number): RoadInfo | null {
    let best: { d: number; r: TileData['roads'][number] } | null = null;
    for (const t of this.tiles.values()) {
      if (!t.data || this.tileDist(t, x, z) > 30) continue;
      for (const r of t.data.roads) {
        if (!MOTOR.has(r.kind) && r.kind !== 'pedestrian') continue;
        for (let k = 3; k < r.pts.length; k += 3) {
          const d = segDist(x, z, r.pts[k - 3], r.pts[k - 1], r.pts[k], r.pts[k + 2]);
          const dy = Math.abs(r.pts[k - 2] - (y - 1.1));
          const score = d.dist + dy * 3;
          if (d.dist < r.width / 2 + 6 && (!best || score < best.d)) best = { d: score, r };
        }
      }
    }
    if (!best) return null;
    return { name: best.r.name, nameBn: best.r.nameBn, kind: best.r.kind };
  }

  roadPose(x: number, y: number, z: number): Pose | null {
    let best: { score: number; px: number; py: number; pz: number; dx: number; dz: number; r: TileData['roads'][number] } | null = null;
    for (const r of this.loadedRoads()) {
      if (!MOTOR.has(r.kind) || r.width < 5) continue;
      for (let k = 3; k < r.pts.length; k += 3) {
        const ax = r.pts[k - 3], ay = r.pts[k - 2], az = r.pts[k - 1], bx = r.pts[k], by = r.pts[k + 1], bz = r.pts[k + 2];
        const s = segDist(x, z, ax, az, bx, bz);
        const py = ay + (by - ay) * s.t;
        const score = s.dist + Math.abs(py - (y - 1.1)) * 2;
        if (score < 250 && (!best || score < best.score)) {
          const l = Math.hypot(bx - ax, bz - az) || 1;
          best = { score, px: s.qx, py, pz: s.qz, dx: (bx - ax) / l, dz: (bz - az) / l, r };
        }
      }
    }
    if (!best) return null;
    // Keep the bus's current direction on two-way roads; stay in the left lane (Bangladesh).
    let { dx, dz } = best;
    if (!best.r.oneway) {
      const fx = -Math.sin(this.lastYaw), fz = -Math.cos(this.lastYaw);
      if (dx * fx + dz * fz < 0) { dx = -dx; dz = -dz; }
    }
    const off = Math.max(0, best.r.width / 2 - 1.8);
    return { x: best.px + dz * off, y: best.py + 1.5, z: best.pz - dx * off, yaw: Math.atan2(-dx, -dz) };
  }

  /** Set by the game before calling roadPose, so resets keep the travel direction. */
  lastYaw = 0;

  minimapRoads(x: number, z: number, radius: number): MinimapRoad[] {
    const out: MinimapRoad[] = [];
    for (const t of this.tiles.values()) {
      if (!t.data || this.tileDist(t, x, z) > radius) continue;
      for (const r of t.data.roads) out.push({ kind: r.kind, width: r.width, pts: r.pts });
    }
    return out;
  }

  minimapPoints(x: number, z: number, radius: number): MinimapPoint[] {
    const out: MinimapPoint[] = [];
    for (const t of this.tiles.values()) {
      if (!t.data || this.tileDist(t, x, z) > radius) continue;
      for (const p of t.data.points) if (p.kind === 'bus_stop') out.push({ kind: 'stop', x: p.x, z: p.z, nameBn: p.nameBn ?? p.name });
    }
    return out;
  }

  private overviewPromise: Promise<RegionOverview | null> | null = null;
  overview() {
    this.overviewPromise ??= fetch(this.base + 'overview.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    return this.overviewPromise;
  }

  dispose() {
    this.disposed = true;
    for (const t of [...this.tiles.values()]) this.unload(t);
    this.world.removeCollider(this.ground, false);
    this.root.removeFromParent();
  }
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz || 1e-9;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  const qx = ax + dx * t, qz = az + dz * t;
  return { dist: Math.hypot(px - qx, pz - qz), t, qx, qz };
}

export function disposeGroup(g: THREE.Object3D) {
  g.removeFromParent();
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose(); // shared prop geometry stays
    else if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.MeshStandardMaterial | undefined;
    if (mat?.userData?.perTile) { mat.map?.dispose(); mat.dispose(); }
  });
}
