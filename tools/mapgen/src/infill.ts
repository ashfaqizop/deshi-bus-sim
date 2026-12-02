// Phase C — fill the ground OSM leaves empty, so the city reads as dense Dhaka instead of bare dirt.
//  1. Infill buildings on free plots near streets: aligned to the nearest road, 1–2 m gullies, heights by zone.
//  2. Paved strips under flyovers / the expressway (they are parking & stalls in Dhaka, never bare dirt).
//  3. Trees in leftover pockets too small or awkward to build on.
// Runs on the finished tiles (sees roads, junctions, buildings, areas, lines). Deterministic: same input → same city.
import type { Area, AreaKind, Building, BuildingKind, PointFeature, Road, TileData } from '../../../packages/map/src/types.ts';

const RES = 2; // metres per raster cell
const FREE = 0, BLOCK = 1;
const PED = /footway|path|cycleway|steps|pedestrian/;
const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
const OPEN_AREAS = new Set<AreaKind>(['park', 'grass', 'water', 'wood', 'scrub', 'sand', 'pitch', 'playground', 'parking', 'plaza', 'cemetery', 'railway', 'farmland', 'construction']);
const ZONES: Partial<Record<AreaKind, number>> = { residential: 1, commercial: 2, industrial: 3, institutional: 4, other: 1 };

export interface InfillStats { buildings: number; trees: number; deckStrips: number; freeBefore: number; freeAfter: number }
export interface Box { x0: number; z0: number; x1: number; z1: number }

const hash = (a: number, b = 0) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };

export function infill(tiles: Map<string, TileData>, box: Box, tileSize: number,
  addArea: (ring: [number, number][], kind: AreaKind, id: number) => void): InfillStats {
  const W = Math.ceil((box.x1 - box.x0) / RES), H = Math.ceil((box.z1 - box.z0) / RES);
  const mask = new Uint8Array(W * H);
  const zone = new Uint8Array(W * H);
  const ci = (x: number) => Math.floor((x - box.x0) / RES), cj = (z: number) => Math.floor((z - box.z0) / RES);
  const set = (i: number, j: number, v: number, m = mask) => { if (i >= 0 && j >= 0 && i < W && j < H) m[j * W + i] = v; };
  const get = (x: number, z: number) => { const i = ci(x), j = cj(z); return i < 0 || j < 0 || i >= W || j >= H ? BLOCK : mask[j * W + i]; };

  const all = [...tiles.values()];
  // ---- rasterise blockers ----
  const stampSeg = (ax: number, az: number, bx: number, bz: number, half: number, m = mask, v = BLOCK) => {
    const L = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(L / (RES * 0.5)));
    const r = Math.ceil(half / RES);
    for (let s = 0; s <= steps; s++) {
      const x = ax + ((bx - ax) * s) / steps, z = az + ((bz - az) * s) / steps;
      const i0 = ci(x), j0 = cj(z);
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        const cx = box.x0 + (i0 + di + 0.5) * RES, cz = box.z0 + (j0 + dj + 0.5) * RES;
        // distance from cell centre to the segment
        const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez || 1;
        const t = Math.max(0, Math.min(1, ((cx - ax) * ex + (cz - az) * ez) / L2));
        if (Math.hypot(cx - ax - ex * t, cz - az - ez * t) <= half) set(i0 + di, j0 + dj, v, m);
      }
    }
  };
  const fillRing = (ring: number[], v: number, m = mask, pad = 0) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let k = 0; k < ring.length; k += 2) { x0 = Math.min(x0, ring[k]); x1 = Math.max(x1, ring[k]); z0 = Math.min(z0, ring[k + 1]); z1 = Math.max(z1, ring[k + 1]); }
    for (let j = cj(z0 - pad); j <= cj(z1 + pad); j++) for (let i = ci(x0 - pad); i <= ci(x1 + pad); i++) {
      const x = box.x0 + (i + 0.5) * RES, z = box.z0 + (j + 0.5) * RES;
      if (pip(x, z, ring) || (pad > 0 && ringDist(x, z, ring) <= pad)) set(i, j, v, m);
    }
  };
  // Zones first (landuse), then hard blockers on top.
  for (const t of all) for (const a of t.areas) { const z = ZONES[a.kind]; if (z) fillRing(a.outer, z, zone); }
  for (const t of all) {
    for (const a of t.areas) if (OPEN_AREAS.has(a.kind)) fillRing(a.outer, BLOCK);
    for (const b of t.buildings) fillRing(b.outer, BLOCK, mask, 1.6);
    for (const j of t.junctions) if (j.poly.length >= 6) fillRing(j.poly, BLOCK, mask, 2);
    for (const r of t.roads) {
      const ped = PED.test(r.kind);
      const half = ped ? r.width / 2 + 0.8 : r.width / 2 + Math.max(r.walkL, r.walkR) + 1.8;
      for (let k = 3; k < r.pts.length; k += 3) stampSeg(r.pts[k - 3], r.pts[k - 1], r.pts[k], r.pts[k + 2], r.elevated ? r.width / 2 + 2.5 : half);
    }
    for (const l of t.lines) {
      const half = l.kind === 'rail' || l.kind === 'tram' ? 6 : l.kind === 'river' || l.kind === 'canal' || l.kind === 'stream' || l.kind === 'drain' ? (l.width ?? 6) / 2 + 3
        : l.kind === 'wall' || l.kind === 'fence' || l.kind === 'hedge' ? 0.9 : 0;
      if (half) for (let k = 3; k < l.pts.length; k += 3) stampSeg(l.pts[k - 3], l.pts[k - 1], l.pts[k], l.pts[k + 2], half);
    }
  }
  let freeBefore = 0;
  for (let k = 0; k < mask.length; k++) if (mask[k] === FREE) freeBefore++;

  // Road segment index (ground motor roads) for orientation + frontage.
  type Seg = { ax: number; az: number; bx: number; bz: number; r: Road };
  const SG = 40, segGrid = new Map<string, Seg[]>();
  for (const t of all) for (const r of t.roads) {
    if (PED.test(r.kind) || r.elevated) continue;
    for (let k = 3; k < r.pts.length; k += 3) {
      const s: Seg = { ax: r.pts[k - 3], az: r.pts[k - 1], bx: r.pts[k], bz: r.pts[k + 2], r };
      for (let i = Math.floor(Math.min(s.ax, s.bx) / SG); i <= Math.floor(Math.max(s.ax, s.bx) / SG); i++)
        for (let j = Math.floor(Math.min(s.az, s.bz) / SG); j <= Math.floor(Math.max(s.az, s.bz) / SG); j++) {
          const key = `${i},${j}`; let l = segGrid.get(key); if (!l) segGrid.set(key, (l = [])); l.push(s);
        }
    }
  }
  const nearestRoad = (x: number, z: number, maxD: number) => {
    let best: { d: number; s: Seg; t: number } | null = null;
    for (let i = Math.floor((x - maxD) / SG); i <= Math.floor((x + maxD) / SG); i++)
      for (let j = Math.floor((z - maxD) / SG); j <= Math.floor((z + maxD) / SG); j++)
        for (const s of segGrid.get(`${i},${j}`) ?? []) {
          const ex = s.bx - s.ax, ez = s.bz - s.az, L2 = ex * ex + ez * ez || 1;
          const t = Math.max(0, Math.min(1, ((x - s.ax) * ex + (z - s.az) * ez) / L2));
          const d = Math.hypot(x - s.ax - ex * t, z - s.az - ez * t);
          if (d <= maxD && (!best || d < best.d)) best = { d, s, t };
        }
    return best;
  };

  // ---- 1. infill buildings ----
  const SIZES: [number, number][] = [[16, 14], [14, 12], [12, 14], [12, 10], [10, 12], [9, 9], [8, 10], [7, 7], [6, 6]]; // [frontage, depth]
  const out = { buildings: 0, trees: 0, deckStrips: 0 };
  const treeSpots: [number, number][] = [];
  const tileOf = (x: number, z: number) => tiles.get(`${Math.floor(x / tileSize)}_${Math.floor(z / tileSize)}`);
  const seeds: [number, number, number][] = [];
  const STEP = 5;
  for (let z = box.z0 + STEP / 2; z < box.z1; z += STEP) for (let x = box.x0 + STEP / 2; x < box.x1; x += STEP) seeds.push([x, z, hash(x, z)]);
  seeds.sort((a, b) => a[2] - b[2]);
  let gid = 0;
  for (const [sx, sz, h] of seeds) {
    if (get(sx, sz) !== FREE) continue;
    const near = nearestRoad(sx, sz, 70);
    if (!near) { treeSpots.push([sx, sz]); continue; }
    const s = near.s;
    const L = Math.hypot(s.bx - s.ax, s.bz - s.az) || 1;
    const ux = (s.bx - s.ax) / L, uz = (s.bz - s.az) / L; // along road
    const qx = s.ax + (s.bx - s.ax) * near.t, qz = s.az + (s.bz - s.az) * near.t;
    let vx = sx - qx, vz = sz - qz; const vl = Math.hypot(vx, vz) || 1; vx /= vl; vz /= vl; // away from road
    if (Math.abs(ux * vx + uz * vz) > 0.5) { vx = -uz; vz = ux; if ((sx - qx) * vx + (sz - qz) * vz < 0) { vx = -vx; vz = -vz; } }
    let placed: number[] | null = null;
    for (const [fw, dp] of SIZES) {
      // Rectangle whose front edge is nearest the road, centred on the seed along the road.
      const fits = (fw2: number, dp2: number) => {
        for (let a = -fw2 / 2; a <= fw2 / 2 + 1e-6; a += 1.5) for (let b = -dp2 / 2; b <= dp2 / 2 + 1e-6; b += 1.5)
          if (get(sx + ux * a + vx * b, sz + uz * a + vz * b) !== FREE) return false;
        return true;
      };
      if (!fits(fw, dp)) continue;
      const c = (a: number, b: number): [number, number] => [sx + ux * a + vx * b, sz + uz * a + vz * b];
      const ring = [c(-fw / 2, -dp / 2), c(fw / 2, -dp / 2), c(fw / 2, dp / 2), c(-fw / 2, dp / 2)];
      // Same winding as build.ts outlines (osm.ts signedArea > 0, i.e. this raw sum < 0).
      let area2 = 0; for (let k = 0; k < 4; k++) { const p = ring[k], q = ring[(k + 1) % 4]; area2 += p[0] * q[1] - q[0] * p[1]; }
      if (area2 > 0) ring.reverse();
      placed = ring.flatMap(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
      // Reserve footprint + gully (1–2 m) so neighbours keep a lane between them.
      fillRing(placed, BLOCK, mask, 1 + hash(h, 3));
      const zi = ci(sx), zj = cj(sz);
      const zn = zi >= 0 && zj >= 0 && zi < W && zj < H ? zone[zj * W + zi] : 0;
      const frontage = near.d < 28 && MAJOR.has(s.r.kind);
      const small = fw * dp < 70;
      let kind: BuildingKind = 'residential', levels = 4 + Math.floor(hash(h, 5) * 5); // 4–8 floors
      if (small) { kind = 'hut'; levels = 1 + (hash(h, 6) < 0.3 ? 1 : 0); }
      else if (zn === 3) { kind = 'industrial'; levels = 2 + Math.floor(hash(h, 7) * 3); }
      else if (frontage || zn === 2) { kind = 'retail'; levels = 5 + Math.floor(hash(h, 8) * 7); }
      else if (zn === 4) { kind = 'education'; levels = 3 + Math.floor(hash(h, 9) * 4); }
      const height = Math.round((kind === 'hut' ? 3.2 * levels : 3.1 * levels + 0.6) * 10) / 10;
      const b: Building = { id: 8e12 + gid++, kind, outer: placed, height, minHeight: 0, levels, gen: true };
      const t = tileOf(sx, sz);
      if (t) { t.buildings.push(b); out.buildings++; }
      break;
    }
    if (!placed) treeSpots.push([sx, sz]);
  }

  // ---- 2. paved strips under elevated decks ----
  let did = 0;
  for (const t of all) for (const r of t.roads) {
    if (!r.elevated || PED.test(r.kind)) continue;
    for (let k = 3; k < r.pts.length; k += 3) {
      if (Math.min(r.pts[k - 2], r.pts[k + 1]) < 4.5) continue;
      const ax = r.pts[k - 3], az = r.pts[k - 1], bx = r.pts[k], bz = r.pts[k + 2];
      const L = Math.hypot(bx - ax, bz - az); if (L < 1) continue;
      const nx = -(bz - az) / L, nz = (bx - ax) / L, hw = r.width / 2 + 1;
      addArea([[ax + nx * hw, az + nz * hw], [ax - nx * hw, az - nz * hw], [bx - nx * hw, bz - nz * hw], [bx + nx * hw, bz + nz * hw]], 'parking', 7e12 + did++);
      out.deckStrips++;
    }
  }

  // ---- 3. trees in leftover pockets (sparser than parks; skip if blocked meanwhile) ----
  let tid = 0;
  for (const [x, z] of treeSpots) {
    if (get(x, z) !== FREE || hash(x, z + 17) > 0.16) continue;
    const jx = x + (hash(x, 3) - 0.5) * 3, jz = z + (hash(z, 4) - 0.5) * 3;
    const t = tileOf(jx, jz);
    if (!t) continue;
    const p: PointFeature = { id: 6e12 + tid++, kind: 'tree', x: Math.round(jx * 10) / 10, z: Math.round(jz * 10) / 10, yaw: 0 };
    t.points.push(p);
    stampSeg(jx, jz, jx, jz, 7); // keep trees ≥ ~8 m apart
    out.trees++;
  }

  let freeAfter = 0;
  for (let k = 0; k < mask.length; k++) if (mask[k] === FREE) freeAfter++;
  return { ...out, freeBefore: Math.round((freeBefore * RES * RES) / 1e4), freeAfter: Math.round((freeAfter * RES * RES) / 1e4) };
}

function pip(x: number, z: number, ring: number[]) {
  let inside = false;
  for (let i = 0, j = ring.length / 2 - 1; i < ring.length / 2; j = i++) {
    const xi = ring[i * 2], zi = ring[i * 2 + 1], xj = ring[j * 2], zj = ring[j * 2 + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function ringDist(x: number, z: number, ring: number[]) {
  let d = Infinity;
  for (let i = 0, j = ring.length / 2 - 1; i < ring.length / 2; j = i++) {
    const ax = ring[j * 2], az = ring[j * 2 + 1], bx = ring[i * 2], bz = ring[i * 2 + 1];
    const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / L2));
    d = Math.min(d, Math.hypot(x - ax - ex * t, z - az - ez * t));
  }
  return d;
}

export type { Area };
